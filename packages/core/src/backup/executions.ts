import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lt, notExists, sql } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { backupCopies, backupExecutions } from "../db/schema";
import { dumpKey, removeFromBucket } from "./bucket";
import { isIdle, withBackupLock } from "./lock";
import { momentOf } from "./plan";
import { localBackups, removeLocal } from "./run";
import type { BackupActor } from "./settings";
import { BUSY, openStorage, storageById, storageProblem, type StorageDeps } from "./storages";

export type ExecutionRow = typeof backupExecutions.$inferSelect;
export type CopyRow = typeof backupCopies.$inferSelect;
export type Trigger = "schedule" | "manual" | "import" | "found";
export type Execution = ExecutionRow & {
  copies: (Pick<CopyRow, "storageId" | "storageName" | "ok" | "reason"> & { path: string | null })[];
};

export type StartResult = { ok: true; id: string } | { ok: false; running: string | null };

type Start = { trigger: Trigger; by?: BackupActor | null; now?: Date; claim?: boolean };

/** The entry of a new run, "In progress" until a worker has done it. None is made while something runs. */
export async function startIn(
  tx: Pick<Db, "insert">,
  { trigger, by = null, now = new Date(), claim = false }: Start,
) {
  const [row] = await tx
    .insert(backupExecutions)
    .values({
      trigger,
      startedBy: by?.memberId ?? null,
      startedByName: by ? by.name || by.email : null,
      startedAt: now,
      ...(claim ? { claimedAt: now, heartbeatAt: now } : {}),
    })
    .returning({ id: backupExecutions.id });
  return row!.id;
}

export function startExecution(db: Db, start: Start): Promise<StartResult> {
  return withBackupLock(db, async (tx): Promise<StartResult> => {
    if (!(await isIdle(tx))) {
      const [row] = await tx
        .select({ id: backupExecutions.id })
        .from(backupExecutions)
        .where(eq(backupExecutions.state, "running"));
      return { ok: false, running: row?.id ?? null };
    }
    const id = await startIn(tx, start);
    if (start.by)
      await record(tx, {
        action: "backup.started",
        memberId: start.by.memberId,
        actorEmail: start.by.email,
        actorName: start.by.name,
        ip: start.by.ip,
        targetType: "backup",
        targetId: id,
      });
    return { ok: true, id };
  });
}

/** Takes the run that waits, so that two workers never do the same one. */
export async function claimExecution(db: Db, now: Date): Promise<ExecutionRow | null> {
  const [row] = await db
    .update(backupExecutions)
    .set({ claimedAt: now, heartbeatAt: now })
    .where(and(eq(backupExecutions.state, "running"), isNull(backupExecutions.claimedAt)))
    .returning();
  return row ?? null;
}

const SILENT_MS = 2 * 60_000;

/** A run whose worker gave no sign of life for two minutes will not end by itself. */
export async function failAbandoned(db: Db, now: Date): Promise<ExecutionRow[]> {
  return db
    .update(backupExecutions)
    .set({
      state: "failed",
      endedAt: now,
      output: sql`${backupExecutions.output} || ${"The worker stopped while this backup ran."}`,
    })
    .where(
      and(
        eq(backupExecutions.state, "running"),
        lt(backupExecutions.heartbeatAt, new Date(now.getTime() - SILENT_MS)),
      ),
    )
    .returning();
}

/**
 * Brings the entries in line with the backup folder: a backup without an entry (taken before this list existed, or
 * copied there) gets one, and an entry whose file is gone says so.
 */
export async function matchFolder(db: Db, dir: string): Promise<void> {
  const files = await localBackups(dir);
  const names = files.map((f) => f.name);
  await db
    .update(backupExecutions)
    .set({ local: sql`${names.length ? inArray(backupExecutions.name, names) : sql`false`}` })
    .where(isNotNull(backupExecutions.name));
  if (files.length === 0) return;
  await db
    .insert(backupExecutions)
    .values(
      files.map((f) => {
        const at = momentOf(f.name)!;
        return {
          trigger: "found",
          state: "success" as const,
          name: f.name,
          sizeBytes: f.dumpBytes + f.files.reduce((sum, o) => sum + o.size, 0),
          local: true,
          startedAt: at,
          claimedAt: at,
          endedAt: at,
          output: "Found in the backup folder.",
        };
      }),
    )
    .onConflictDoNothing();
}

export const PAGE_SIZE = 20;

export async function listExecutions(
  deps: Pick<StorageDeps, "db" | "box" | "appUrl">,
  page = 1,
): Promise<{ rows: Execution[]; pages: number; clean: { failed: number; deleted: number } }> {
  const { db } = deps;
  const rows = await db
    .select()
    .from(backupExecutions)
    .orderBy(desc(backupExecutions.startedAt))
    .limit(PAGE_SIZE)
    .offset((Math.max(1, page) - 1) * PAGE_SIZE);
  const [total] = await db.select({ n: count() }).from(backupExecutions);
  return {
    rows: await withCopies(deps, rows),
    pages: Math.max(1, Math.ceil(total!.n / PAGE_SIZE)),
    clean: {
      failed: await db.$count(backupExecutions, eq(backupExecutions.state, "failed")),
      deleted: await db.$count(backupExecutions, gone(db)),
    },
  };
}

async function withCopies(
  { db, box, appUrl }: Pick<StorageDeps, "db" | "box" | "appUrl">,
  rows: ExecutionRow[],
): Promise<Execution[]> {
  if (rows.length === 0) return [];
  const copies = await db
    .select()
    .from(backupCopies)
    .where(
      inArray(
        backupCopies.executionId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(backupCopies.createdAt));
  const paths = new Map<string, string>();
  for (const id of new Set(copies.map((c) => c.storageId))) {
    const storage = id ? await storageById(db, id) : null;
    if (storage) paths.set(storage.id, dumpKey(openStorage({ box, appUrl }, storage), ""));
  }
  return rows.map((row) => ({
    ...row,
    copies: copies
      .filter((c) => c.executionId === row.id)
      .map(({ storageId, storageName, ok, reason }) => ({
        storageId,
        storageName,
        ok,
        reason,
        path: ok && storageId ? (paths.get(storageId)?.replace(/\.dump$/, `${row.name}.dump`) ?? null) : null,
      })),
  }));
}

/** The last run that ended, and the last one that left a backup. For the line at the top of the page. */
export async function lastExecutions(
  deps: Pick<StorageDeps, "db" | "box" | "appUrl">,
): Promise<{ last: Execution | null; good: Execution | null }> {
  const newest = (where?: ReturnType<typeof eq>) =>
    deps.db.select().from(backupExecutions).where(where).orderBy(desc(backupExecutions.startedAt)).limit(1);
  const [last] = await withCopies(deps, await newest());
  const [good] = await withCopies(
    deps,
    await newest(inArray(backupExecutions.state, ["success", "warning"])),
  );
  return { last: last ?? null, good: good ?? null };
}

export async function executionById(
  deps: Pick<StorageDeps, "db" | "box" | "appUrl">,
  id: string,
): Promise<Execution | null> {
  const [row] = await withCopies(
    deps,
    await deps.db.select().from(backupExecutions).where(eq(backupExecutions.id, id)),
  );
  return row ?? null;
}

/** A finished backup that is nowhere any more. */
const gone = (db: Pick<Db, "select">) =>
  and(
    inArray(backupExecutions.state, ["success", "warning"]),
    eq(backupExecutions.local, false),
    notExists(
      db
        .select({ one: sql`1` })
        .from(backupCopies)
        .where(
          and(
            eq(backupCopies.executionId, backupExecutions.id),
            eq(backupCopies.ok, true),
            isNotNull(backupCopies.storageId),
          ),
        ),
    ),
  );

export async function cleanExecutions(db: Db, what: "failed" | "deleted"): Promise<number> {
  const rows = await db
    .delete(backupExecutions)
    .where(what === "failed" ? eq(backupExecutions.state, "failed") : gone(db))
    .returning({ id: backupExecutions.id });
  return rows.length;
}

export type DeleteResult = { ok: true } | { ok: false; status: 404 | 409 | 502; message: string };

/** Deletes a backup from this server together with its entry and, when asked, its copies. */
export async function deleteExecution(
  deps: Pick<StorageDeps, "db" | "box" | "appUrl"> & { dir: string },
  actor: BackupActor,
  id: string,
  withStorages: boolean,
): Promise<DeleteResult> {
  return withBackupLock(deps.db, async (tx): Promise<DeleteResult> => {
    const [row] = await tx.select().from(backupExecutions).where(eq(backupExecutions.id, id));
    if (!row) return { ok: false, status: 404, message: "This backup was deleted already." };
    if (!(await isIdle(tx))) return BUSY;
    const copies = await tx.select().from(backupCopies).where(eq(backupCopies.executionId, id));
    if (withStorages && row.name)
      for (const copy of copies.filter((c) => c.ok && c.storageId)) {
        const storage = await storageById(tx, copy.storageId!);
        if (!storage) continue;
        const bucket = openStorage(deps, storage);
        try {
          await removeFromBucket(bucket, [row.name]);
        } catch (error) {
          const { message } = storageProblem(error, storage);
          return {
            ok: false,
            status: 502,
            message: `The copy in ${storage.name} could not be deleted. ${message} The backup is still listed.`,
          };
        } finally {
          bucket.client.destroy();
        }
        await tx.delete(backupCopies).where(eq(backupCopies.id, copy.id));
      }
    if (row.name) await removeLocal(deps.dir, [row.name]);
    await tx.delete(backupExecutions).where(eq(backupExecutions.id, id));
    await record(tx, {
      action: "backup.deleted",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      targetType: "backup",
      targetId: id,
      targetLabel: row.name,
      details: { copies: withStorages },
    });
    return { ok: true };
  });
}
