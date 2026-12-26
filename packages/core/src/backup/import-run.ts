import { createWriteStream } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { and, count, eq, like } from "drizzle-orm";
import postgres from "postgres";
import { record } from "../activity/record";
import { bootstrap } from "../bootstrap";
import { SecretDecryptError, type SecretBox } from "../crypto/secrets";
import { createDb, type Db } from "../db/client";
import { migrationsFolder, runMigrations } from "../db/migrations";
import {
  aiKeys,
  backupCopies,
  backupExecutions,
  backupStorages,
  connectionCredentials,
  members,
  roles,
  settings,
  socialAccounts,
} from "../db/schema";
import { logger } from "../logging/logger";
import { unpack } from "./archive";
import { readObject, sizeOf } from "./bucket";
import { beforeName, createDatabase, dropLeftover, importName, swapDatabases, urlFor } from "./databases";
import { executeBackup, type RunnerDeps } from "./execute";
import { startIn } from "./executions";
import { IMPORT_KEY } from "./lock";
import { beginMaintenance } from "./maintenance";
import { isSafeKey, stampOf } from "./plan";
import { readDump } from "./restore";
import type { BackupObject } from "./run";
import { putSetting } from "./settings";
import { settleRestored } from "./settle";
import {
  ImportError,
  NOT_A_BACKUP,
  UNCHANGED,
  UPLOADS,
  insideFolder,
  manifestNear,
  startsLikeDump,
  withStorage,
  type ImportDeps,
  type ImportSource,
  type ImportState,
} from "./import";

type Contents = { dump: string; files: BackupObject[] | null; read: (key: string) => Promise<Buffer> };

/** The backup as files on this server. `work` is a folder of its own that is removed afterwards. */
async function fetchContents(deps: ImportDeps, source: ImportSource, work: string): Promise<Contents> {
  const listOf = (text: string | Buffer | null) =>
    text === null ? null : (JSON.parse(text.toString()) as { objects: BackupObject[] }).objects;
  if (source.from === "storage") {
    await mkdir(work, { recursive: true });
    const dump = join(work, basename(source.path));
    const manifest = await withStorage(deps, source, async (b) => {
      const out = await b.client.send(new GetObjectCommand({ Bucket: b.bucket, Key: source.path }));
      await pipeline(out.Body as Readable, createWriteStream(dump));
      const key = manifestNear(source.path);
      return (await sizeOf(b, key)) === null ? null : readObject(b, key);
    });
    const objects = join(dirname(dirname(source.path)), "media", "objects");
    return {
      dump,
      files: listOf(manifest),
      read: (key) =>
        withStorage(deps, source, (b) => readObject(b, `${objects}/${key}`.replace(/^\.?\//, ""))),
    };
  }
  let dump = await insideFolder(deps.dir, source.path);
  if (!(await startsLikeDump(dump))) {
    await unpack(dump, work);
    const [name] = (await readdir(join(work, "postgres")).catch(() => [])).filter((f) => f.endsWith(".dump"));
    if (!name) throw new ImportError(NOT_A_BACKUP);
    dump = join(work, "postgres", name);
  }
  const objects = join(dirname(dirname(dump)), "media", "objects");
  const regular = async (file: string) => {
    // Somebody else may have packed the archive: a link in it could lead to any file of the server.
    if (!(await lstat(file)).isFile()) throw new ImportError(NOT_A_BACKUP);
    return readFile(file);
  };
  await regular(dump).catch((error: unknown) => {
    throw error instanceof ImportError ? error : new ImportError(NOT_A_BACKUP);
  });
  return {
    dump,
    files: listOf(await regular(manifestNear(dump)).catch(() => null)),
    read: (key) => regular(join(objects, key)),
  };
}

/** The newest migration this version knows. A backup of a newer version has tables it cannot use. */
async function refuseNewer(url: string): Promise<void> {
  const journal = JSON.parse(await readFile(join(migrationsFolder, "meta/_journal.json"), "utf8")) as {
    entries: { when: number }[];
  };
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [row] = await sql<
      { at: string | null }[]
    >`select max(created_at) as at from drizzle.__drizzle_migrations`;
    if (Number(row?.at ?? 0) > Math.max(...journal.entries.map((e) => e.when)))
      throw new ImportError(
        "The backup is from a newer version of the Studio. Update the Studio, then import it.",
      );
  } finally {
    await sql.end({ timeout: 1 });
  }
}

/** One Owner who can sign in, and secrets that this Studio's key opens. */
async function inspect(db: Db, box: SecretBox): Promise<void> {
  const [owners] = await db
    .select({ n: count() })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(roles.builtInKey, "owner"), eq(members.status, "active")));
  if (!owners?.n) throw new ImportError("The backup has no Owner, so nobody could manage the Studio.");
  const sealed = [
    ...(await db.select({ v: socialAccounts.credentialsEnc }).from(socialAccounts)),
    ...(await db.select({ v: connectionCredentials.valuesEnc }).from(connectionCredentials)),
    ...(await db.select({ v: aiKeys.credentialEnc }).from(aiKeys)),
    ...(await db.select({ v: backupStorages.keysEnc }).from(backupStorages)),
  ].flatMap((r) => (r.v ? [r.v] : []));
  try {
    for (const value of sealed) box.decrypt(value);
  } catch (error) {
    if (!(error instanceof SecretDecryptError)) throw error;
    throw new ImportError(
      "The backup was made with another ENCRYPTION_KEY, so its accounts could not be read. Set ENCRYPTION_KEY to the value of that time and import it again.",
    );
  }
}

const BATCH = 500;

/** Storages, entries and the schedule are facts about now, not about the day of the backup: they go along. */
async function carryBackups(from: Db, to: Db): Promise<void> {
  const known = new Set((await to.select({ id: members.id }).from(members)).map((m) => m.id));
  const storages = await from.select().from(backupStorages);
  const executions = (await from.select().from(backupExecutions)).map((e) => ({
    ...e,
    startedBy: e.startedBy && known.has(e.startedBy) ? e.startedBy : null,
  }));
  const copies = await from.select().from(backupCopies);
  const own = await from.select().from(settings).where(like(settings.key, "backup%"));
  await to.transaction(async (tx) => {
    await tx.delete(backupExecutions);
    await tx.delete(backupStorages);
    await tx.delete(settings).where(like(settings.key, "backup%"));
    for (let i = 0; i < storages.length; i += BATCH)
      await tx.insert(backupStorages).values(storages.slice(i, i + BATCH));
    for (let i = 0; i < executions.length; i += BATCH)
      await tx.insert(backupExecutions).values(executions.slice(i, i + BATCH));
    for (let i = 0; i < copies.length; i += BATCH)
      await tx.insert(backupCopies).values(copies.slice(i, i + BATCH));
    if (own.length > 0) await tx.insert(settings).values(own.map((s) => ({ ...s, updatedBy: null })));
  });
}

async function putMissingFiles(deps: RunnerDeps, contents: Contents): Promise<number> {
  if (!contents.files || !deps.store) return 0;
  const there = new Map(
    (
      await deps.store.list().catch((error: unknown) => {
        if (error instanceof Error && error.name === "NoSuchBucket") return [];
        throw error;
      })
    ).map((o) => [o.key, o.size]),
  );
  let put = 0;
  for (const file of contents.files) {
    if (!isSafeKey(file.key) || there.get(file.key) === file.size) continue;
    await deps.store.put(file.key, await contents.read(file.key), file.contentType);
    put += 1;
  }
  return put;
}

export const IMPORT_STEPS = [
  "Backing up the present state",
  "Reading the backup into a new database",
  "Checking members and the encryption key",
  "Putting back missing files",
  "Switching over",
] as const;

const COMMAND = "pnpm --filter @studio/worker backup:restore -- --yes";

/**
 * Replaces the state of the Studio with a backup. All that can fail happens in a second database; the switch is the
 * last step and one transaction, so a failure at any point leaves the Studio as it was. Never throws.
 */
export async function runImport(
  deps: RunnerDeps,
  request: ImportState,
  /** Ends all other work of this process. It is called once the web app answers nobody any longer. */
  quiet: () => Promise<void> = async () => {},
): Promise<ImportState> {
  const now = () => deps.start.now?.() ?? new Date();
  const stamp = stampOf(now());
  const next = importName(deps.databaseUrl, stamp);
  const nextUrl = urlFor(deps.databaseUrl, next);
  const work = join(deps.dir, UPLOADS, `work-${request.id}`);
  const maintenance = await beginMaintenance(deps.dir, IMPORT_STEPS[0]);
  let restored: ReturnType<typeof createDb> | null = null;
  try {
    await quiet();
    const id = await startIn(deps.db, { trigger: "import", by: request.by, now: now(), claim: true });
    const [row] = await deps.db.select().from(backupExecutions).where(eq(backupExecutions.id, id));
    const present = await executeBackup(deps, row!, { localOnly: true });
    if (present.state !== "success")
      throw new ImportError(`The present state could not be backed up first: ${present.output}`);

    await maintenance.step(IMPORT_STEPS[1]);
    const contents = await fetchContents(deps, request.checked.source, work);
    await dropLeftover(deps.databaseUrl, "import");
    await createDatabase(deps.databaseUrl, next).catch((error: unknown) => {
      if ((error as { code?: string }).code !== "42501") throw error;
      throw new ImportError(
        `The database user may not create a database, so a backup cannot be checked before it takes over. Restore it with the command: ${COMMAND} --dump ${request.checked.name}.dump`,
      );
    });
    await readDump({ databaseUrl: nextUrl, pgBin: deps.pgBin }, contents.dump);
    await refuseNewer(nextUrl);
    await runMigrations(nextUrl);

    await maintenance.step(IMPORT_STEPS[2]);
    restored = createDb(nextUrl, 2);
    await bootstrap(restored.db, { ownerEmail: undefined });
    await inspect(restored.db, deps.box);

    await maintenance.step(IMPORT_STEPS[3]);
    const files = await putMissingFiles(deps, contents);

    await maintenance.step(IMPORT_STEPS[4]);
    const { missed } = await settleRestored(restored.db, now(), deps.db);
    await carryBackups(deps.db, restored.db);
    const done: ImportState = { ...request, state: "done", endedAt: now().toISOString(), message: null };
    await putSetting(restored.db, IMPORT_KEY, done);
    const known = await restored.db.$count(members, eq(members.id, request.by.memberId));
    await record(restored.db, {
      action: "backup.imported",
      memberId: known ? request.by.memberId : null,
      actorEmail: request.by.email,
      actorName: request.by.name,
      ip: request.by.ip,
      targetType: "backup",
      targetLabel: request.checked.name,
      details: { before: present.name, files, missed },
    });
    await restored.sql.end({ timeout: 5 });
    restored = null;
    await dropLeftover(deps.databaseUrl, "before");
    await swapDatabases(deps.databaseUrl, next, beforeName(deps.databaseUrl, stamp));
    await reconnect(deps.db);
    logger().info({ event: "backup.imported", name: request.checked.name, files, missed }, "backup imported");
    return done;
  } catch (error) {
    logger().error({ event: "backup.import_failed", err: error }, "import failed");
    await restored?.sql.end({ timeout: 1 }).catch(() => {});
    await dropLeftover(deps.databaseUrl, "import").catch(() => {});
    const reason = error instanceof Error ? error.message : String(error);
    const failed: ImportState = {
      ...request,
      state: "failed",
      endedAt: now().toISOString(),
      message: `${reason} ${UNCHANGED}`,
    };
    await reconnect(deps.db);
    await putSetting(deps.db, IMPORT_KEY, failed);
    return failed;
  } finally {
    await rm(work, { recursive: true, force: true });
    const { source } = request.checked;
    if (source.from === "server" && source.path.startsWith(`${UPLOADS}/`))
      await rm(join(deps.dir, source.path), { force: true });
    await maintenance.end();
  }
}

/** The connections of this process were closed with the switch. The first question may still meet a dead one. */
async function reconnect(db: Db): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await db.$count(members);
      return;
    } catch (error) {
      if (attempt === 5) throw error;
    }
  }
}
