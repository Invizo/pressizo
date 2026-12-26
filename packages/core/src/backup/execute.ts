import { setTimeout as wait } from "node:timers/promises";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { backupCopies, backupExecutions, backupStorages } from "../db/schema";
import { logger } from "../logging/logger";
import type { Mailer } from "../mail/mailer";
import { reportBackup } from "./alerts";
import { backupsIn, removeFromBucket, uploadBackup } from "./bucket";
import { dropLeftover } from "./databases";
import { claimExecution, failAbandoned, startIn, type ExecutionRow } from "./executions";
import { isIdle, withBackupLock } from "./lock";
import { planRetention } from "./plan";
import { pruneLocal, removeLocal, runBackup, type BackupStore } from "./run";
import { nextRun } from "./schedule";
import { HANDLED_KEY, putSetting, readBackupSettings, type BackupSettings } from "./settings";
import { noteStorage, openStorage, storageProblem, type StorageDeps, type StorageRow } from "./storages";

export type RunnerDeps = StorageDeps & {
  databaseUrl: string;
  /** BACKUP_DIR. */
  dir: string;
  store: BackupStore | null;
  mailer: Mailer;
  pgBin?: string;
  /** Waits before the second and the third try of an upload. Tests shorten them. */
  retryDelays?: number[];
  heartbeatMs?: number;
};

export const RETRY_DELAYS_MS = [10_000, 30_000];
const HEARTBEAT_MS = 15_000;
const MAX_OUTPUT = 20_000;

const timeOf = (deps: RunnerDeps) => deps.start.now?.() ?? new Date();
const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Does a run that was claimed: the local backup, the copies, then the limits. Never throws. */
export async function executeBackup(
  deps: RunnerDeps,
  run: ExecutionRow,
  /** The state before an import stays on this server and removes no older backup, least of all the one to import. */
  { localOnly = false } = {},
): Promise<ExecutionRow> {
  const { db } = deps;
  const settings = await readBackupSettings(db, deps.start);
  const lines: string[] = [];
  const say = (line: string) => void lines.push(line);
  const update = async (values: Partial<ExecutionRow>) =>
    (
      await db
        .update(backupExecutions)
        .set({ ...values, output: lines.join("\n").slice(-MAX_OUTPUT) })
        .where(eq(backupExecutions.id, run.id))
        .returning()
    )[0]!;
  const beat = setInterval(() => {
    void db
      .update(backupExecutions)
      .set({ heartbeatAt: new Date() })
      .where(eq(backupExecutions.id, run.id))
      .catch(() => {});
  }, deps.heartbeatMs ?? HEARTBEAT_MS);
  const signal = AbortSignal.timeout(settings.timeoutSeconds * 1000);
  const late = `Stopped after the timeout of ${settings.timeoutSeconds} seconds.`;
  try {
    const result = await runBackup({
      databaseUrl: deps.databaseUrl,
      dir: deps.dir,
      store: deps.store,
      pgBin: deps.pgBin,
      now: () => timeOf(deps),
      signal,
    }).catch((error: unknown) => {
      throw signal.aborted ? new Error(late) : error;
    });
    say(`Database: ${megabytes(result.dumpBytes)}.`);
    say(`Files: ${result.objects}, ${result.objectsCopied} of them new.`);
    await update({ name: result.name, sizeBytes: result.sizeBytes, local: true });

    const failures =
      settings.s3Enabled && !localOnly
        ? await sendCopies(deps, settings, run.id, result.name, signal, say)
        : null;
    if (failures?.length === 0 && settings.localCopy === "delete") {
      await removeLocal(deps.dir, [result.name]);
      say("Deleted from this server after the upload.");
      await update({ local: false });
    }
    if (!localOnly) {
      await applyLimits(deps, settings, result.name, say).catch((error: unknown) =>
        say(`Older backups could not be deleted: ${reasonOf(error)}`),
      );
      // The database an import set aside is in this backup's predecessor, and this one is of the state after it.
      await dropLeftover(deps.databaseUrl, "before").catch((error: unknown) =>
        logger().warn(
          { event: "backup.leftover", err: error },
          "the database from before an import is still there",
        ),
      );
    }
    const done = await update({ state: failures?.length ? "warning" : "success", endedAt: timeOf(deps) });
    logger().info({ event: "backup.done", state: done.state, name: result.name }, "backup finished");
    if (!localOnly) await tell(deps, failures?.length ? failures.join("\n") : null);
    return done;
  } catch (error) {
    say(reasonOf(error));
    logger().error({ event: "backup.failed", err: error }, "backup failed");
    const done = await update({ state: "failed", endedAt: timeOf(deps) });
    await tell(deps, reasonOf(error));
    return done;
  } finally {
    clearInterval(beat);
  }
}

const tell = (deps: RunnerDeps, problem: string | null) =>
  reportBackup(deps, problem, timeOf(deps)).catch((error: unknown) =>
    logger().error({ event: "backup.report_failed", err: error }, "backup state could not be reported"),
  );

/** One storage after the other, each with its own result. Returns what went wrong. */
async function sendCopies(
  deps: RunnerDeps,
  settings: BackupSettings,
  executionId: string,
  name: string,
  signal: AbortSignal,
  say: (line: string) => void,
): Promise<string[]> {
  const failures: string[] = [];
  const storages = settings.storageIds.length
    ? await deps.db.select().from(backupStorages).where(inArray(backupStorages.id, settings.storageIds))
    : [];
  for (const storage of storages) {
    const reason = await sendCopy(deps, storage, name, signal, say);
    await noteStorage(deps.db, storage, reason, timeOf(deps));
    await deps.db
      .insert(backupCopies)
      .values({ executionId, storageId: storage.id, storageName: storage.name, ok: reason === null, reason });
    if (reason) failures.push(`${storage.name}: ${reason}`);
  }
  return failures;
}

async function sendCopy(
  deps: RunnerDeps,
  storage: StorageRow,
  name: string,
  signal: AbortSignal,
  say: (line: string) => void,
): Promise<string | null> {
  const delays = deps.retryDelays ?? RETRY_DELAYS_MS;
  for (let attempt = 0; ; attempt += 1) {
    let bucket;
    try {
      signal.throwIfAborted();
      bucket = openStorage(deps, storage);
      const { files } = await uploadBackup(bucket, deps.dir, name, { signal });
      say(`${storage.name}: complete, ${files} files sent.`);
      return null;
    } catch (error) {
      if (signal.aborted) return "The timeout passed before the upload was complete.";
      const reason = storageProblem(error, storage).message;
      say(`${storage.name}, try ${attempt + 1}: ${reason}`);
      if (attempt >= delays.length) return reason;
    } finally {
      bucket?.client.destroy();
    }
    await wait(delays[attempt], undefined, { signal }).catch(() => {});
  }
}

/** Applies the limits on this server and in each selected storage that has the new backup. */
async function applyLimits(
  deps: RunnerDeps,
  settings: BackupSettings,
  name: string,
  say: (line: string) => void,
): Promise<void> {
  const { db } = deps;
  const now = timeOf(deps);
  const pruned = await pruneLocal(deps.dir, settings.local, now, name);
  if (pruned.length > 0) {
    await db.update(backupExecutions).set({ local: false }).where(inArray(backupExecutions.name, pruned));
    say(`Deleted from this server by the limits: ${pruned.length}.`);
  }
  if (!settings.s3Enabled || !Object.values(settings.s3).some((limit) => limit > 0)) return;
  for (const id of settings.storageIds) {
    const copies = await db
      .select({ copyId: backupCopies.id, name: backupExecutions.name })
      .from(backupCopies)
      .innerJoin(backupExecutions, eq(backupExecutions.id, backupCopies.executionId))
      .where(
        and(eq(backupCopies.storageId, id), eq(backupCopies.ok, true), isNotNull(backupExecutions.name)),
      );
    const [storage] = await db.select().from(backupStorages).where(eq(backupStorages.id, id));
    if (!storage || !copies.some((c) => c.name === name)) continue;
    const bucket = openStorage(deps, storage);
    try {
      const there = await backupsIn(
        bucket,
        copies.map((c) => c.name!),
      );
      const { remove } = planRetention(there, settings.s3, now, name);
      if (remove.length === 0) continue;
      const names = remove.map((b) => b.name);
      await removeFromBucket(bucket, names);
      await db.delete(backupCopies).where(
        inArray(
          backupCopies.id,
          copies.filter((c) => names.includes(c.name!)).map((c) => c.copyId),
        ),
      );
      say(`Deleted from ${storage.name} by the limits: ${names.length}.`);
    } catch (error) {
      say(`Older backups in ${storage.name} could not be deleted: ${storageProblem(error, storage).message}`);
    } finally {
      bucket.client.destroy();
    }
  }
}

/** Starts the backup that is due, if one is. A moment that passes while another backup runs is left out. */
export async function startDue(deps: RunnerDeps): Promise<string | null> {
  const now = timeOf(deps);
  const due = async (db: Parameters<typeof readBackupSettings>[0]) => {
    const s = await readBackupSettings(db, deps.start);
    return s.enabled && nextRun(s.frequency, s.handledUntil, deps.start.zone) <= now;
  };
  if (!(await due(deps.db))) return null;
  return withBackupLock(deps.db, async (tx) => {
    if (!(await due(tx))) return null;
    await putSetting(tx, HANDLED_KEY, now.toISOString());
    return (await isIdle(tx)) ? startIn(tx, { trigger: "schedule", now }) : null;
  });
}

/** What the worker does every few seconds: end what was abandoned, start what is due, do what waits. */
export async function backupTick(deps: RunnerDeps): Promise<ExecutionRow | null> {
  for (const row of await failAbandoned(deps.db, timeOf(deps)))
    await tell(deps, row.output.split("\n").at(-1) ?? null);
  await startDue(deps);
  const run = await claimExecution(deps.db, timeOf(deps));
  return run ? executeBackup(deps, run) : null;
}
