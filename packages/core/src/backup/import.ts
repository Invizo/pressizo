import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, rm, stat, statfs } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import { type Db } from "../db/client";
import { settings } from "../db/schema";
import { lookIntoArchive } from "./archive";
import { readObject, sizeOf, type Bucket } from "./bucket";
import { IMPORT_KEY, isIdle, withBackupLock } from "./lock";
import { readMaintenance } from "./maintenance";
import { isSafeKey, momentOf } from "./plan";
import type { BackupObject } from "./run";
import { putSetting, type BackupActor } from "./settings";
import { BUSY, openStorage, storageById, storageProblem, type StorageDeps } from "./storages";

/** The word an Owner types before the state of the Studio is replaced. */
export const IMPORT_WORD = "RESTORE";

/** `path` is below the backup folder (an uploaded file is put in `imports/` there), or the key in the bucket. */
export type ImportSource =
  { from: "server"; path: string } | { from: "storage"; storageId: string; path: string };
export type CheckedSource = {
  source: ImportSource;
  name: string;
  /** When the backup was taken: from its name, else the date of the file. */
  takenAt: string;
  bytes: number;
  /** How many uploaded files it brings along, "some" for an archive that was not read to its end. Null: none. */
  files: number | "some" | null;
};
export type ImportState = {
  id: string;
  state: "requested" | "running" | "done" | "failed";
  requestedAt: string;
  endedAt: string | null;
  by: BackupActor;
  checked: CheckedSource;
  message: string | null;
};

/** A reason that can be shown as it is. */
export class ImportError extends Error {}
export type ImportDeps = Pick<StorageDeps, "db" | "box" | "appUrl"> & { dir: string };

export const NOT_A_BACKUP =
  "This is no backup of the Studio. Choose a .tar.gz or .dump file that the Studio made.";
const MAGIC = "PGDMP";
export const manifestNear = (dump: string) =>
  join(dirname(dirname(dump)), "media", "manifests", basename(dump).replace(/\.dump$/, ".manifest.json"));

/** A file below the backup folder. A path or a link that leads out of it is no file here. */
export async function insideFolder(dir: string, path: string): Promise<string> {
  const missing = new ImportError(`There is no file ${path} below the backup folder.`);
  const relative = path.trim().replace(/^\/backups\//, "");
  if (!isSafeKey(relative)) throw missing;
  const root = await realpath(dir).catch(() => dir);
  const file = await realpath(join(root, relative)).catch(() => null);
  if (!file?.startsWith(root + sep) || !(await stat(file)).isFile()) throw missing;
  return file;
}

export async function startsLikeDump(file: string): Promise<boolean> {
  const handle = await open(file, "r");
  try {
    const { buffer } = await handle.read(Buffer.alloc(MAGIC.length), 0, MAGIC.length, 0);
    return buffer.toString("latin1") === MAGIC;
  } finally {
    await handle.close();
  }
}

const countOf = (manifest: string | Buffer) =>
  (JSON.parse(manifest.toString()) as { objects: BackupObject[] }).objects.length;

async function checkFile(dir: string, path: string): Promise<Omit<CheckedSource, "source">> {
  const file = await insideFolder(dir, path);
  const { size, mtime } = await stat(file);
  const about = (dump: string, files: CheckedSource["files"]) => {
    const name = basename(dump).replace(/\.dump$/, "");
    return { name, takenAt: (momentOf(name) ?? mtime).toISOString(), bytes: size, files };
  };
  if (await startsLikeDump(file)) {
    const manifest = await readFile(manifestNear(file)).catch(() => null);
    return about(file, manifest && countOf(manifest));
  }
  const inside = await lookIntoArchive(file);
  if (!inside) throw new ImportError(NOT_A_BACKUP);
  return about(inside.dump, inside.manifest ? "some" : null);
}

export async function withStorage<T>(
  deps: ImportDeps,
  source: Extract<ImportSource, { from: "storage" }>,
  work: (b: Bucket) => Promise<T>,
): Promise<T> {
  const storage = /^[0-9a-f-]{36}$/.test(source.storageId)
    ? await storageById(deps.db, source.storageId)
    : null;
  if (!storage) throw new ImportError("Choose a storage.");
  const bucket = openStorage(deps, storage);
  try {
    return await work(bucket);
  } catch (error) {
    throw error instanceof ImportError ? error : new ImportError(storageProblem(error, storage).message);
  } finally {
    bucket.client.destroy();
  }
}

const checkObject = (deps: ImportDeps, source: Extract<ImportSource, { from: "storage" }>) =>
  withStorage(deps, source, async (b) => {
    const key = source.path;
    const bytes = isSafeKey(key) && /\/postgres\/[^/]+\.dump$/.test(`/${key}`) ? await sizeOf(b, key) : null;
    if (bytes === null)
      throw new ImportError(
        "There is no such backup in this storage. Its path ends with /postgres/studio-….dump.",
      );
    const head = await b.client.send(
      new GetObjectCommand({ Bucket: b.bucket, Key: key, Range: "bytes=0-4" }),
    );
    if ((await head.Body!.transformToString("latin1")).slice(0, 5) !== MAGIC)
      throw new ImportError(NOT_A_BACKUP);
    const manifest = manifestNear(key);
    const files = (await sizeOf(b, manifest)) === null ? null : countOf(await readObject(b, manifest));
    const name = basename(key).replace(/\.dump$/, "");
    const takenAt = (momentOf(name) ?? head.LastModified ?? new Date()).toISOString();
    return { name, takenAt, bytes, files };
  });

/** Looks at a backup without changing anything. Throws an ImportError that can be shown. */
export async function checkSource(deps: ImportDeps, source: ImportSource): Promise<CheckedSource> {
  const about =
    source.from === "storage" ? await checkObject(deps, source) : await checkFile(deps.dir, source.path);
  return { source, ...about };
}

export const UPLOADS = "imports";

/** Writes an uploaded backup to the backup folder as it arrives, and leaves room on the disk. */
export async function receiveUpload(
  deps: ImportDeps,
  body: ReadableStream<Uint8Array>,
  declared: number | null,
): Promise<CheckedSource> {
  const folder = join(deps.dir, UPLOADS);
  await mkdir(folder, { recursive: true });
  const disk = await statfs(folder);
  // Reading the backup needs space as well, so an upload may take half of what is free.
  const limit = (disk.bavail * disk.bsize) / 2;
  const full = new ImportError("There is not enough free space on the server for this file.");
  if (declared !== null && declared > limit) throw full;
  const path = `${UPLOADS}/${randomUUID()}`;
  const file = join(deps.dir, path);
  let seen = 0;
  const guard = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      if (seen > limit) done(full);
      else done(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body as never), guard, createWriteStream(file));
    return await checkSource(deps, { from: "server", path });
  } catch (error) {
    await rm(file, { force: true });
    throw error;
  }
}

const DAY_MS = 86_400_000;

/** Uploads nobody imported within a day. */
export async function dropOldUploads(dir: string, now = Date.now()): Promise<void> {
  const folder = join(dir, UPLOADS);
  for (const name of await readdir(folder).catch(() => [])) {
    const { mtimeMs } = await stat(join(folder, name)).catch(() => ({ mtimeMs: now }));
    if (now - mtimeMs > DAY_MS) await rm(join(folder, name), { recursive: true, force: true });
  }
}

export async function readImport(db: Pick<Db, "select">): Promise<ImportState | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, IMPORT_KEY));
  return (row?.value as ImportState | undefined) ?? null;
}

export type ImportRequest = { ok: true; id: string } | { ok: false; status: 409 | 422; message: string };

/** Asks the worker for an import. The caller has made sure that this is an Owner. */
export async function requestImport(
  deps: ImportDeps,
  actor: BackupActor,
  source: ImportSource,
  word: unknown,
  now = new Date(),
): Promise<ImportRequest> {
  if (word !== IMPORT_WORD) return { ok: false, status: 422, message: `Type ${IMPORT_WORD} to confirm.` };
  let checked: CheckedSource;
  try {
    checked = await checkSource(deps, source);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, status: 422, message: error.message };
    throw error;
  }
  return withBackupLock(deps.db, async (tx): Promise<ImportRequest> => {
    if (!(await isIdle(tx))) return BUSY;
    const id = randomUUID();
    await putSetting(tx, IMPORT_KEY, {
      id,
      state: "requested",
      requestedAt: now.toISOString(),
      endedAt: null,
      by: actor,
      checked,
      message: null,
    } satisfies ImportState);
    await record(tx, {
      action: "backup.import_requested",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      targetType: "backup",
      targetLabel: checked.name,
    });
    return { ok: true, id };
  });
}

const WAITING_MS = 2 * 60_000;
export const UNCHANGED = "The Studio runs with the state from before.";
const NOT_TAKEN = `No worker took the import within two minutes. ${UNCHANGED}`;
const waitedTooLong = (state: ImportState, now: Date) =>
  state.state === "requested" && now.getTime() - new Date(state.requestedAt).getTime() > WAITING_MS;

/** The last import as people see it: one that waits in vain has failed, even while no worker is there to say so. */
export async function importStatus(db: Db, now = new Date()): Promise<ImportState | null> {
  const last = await readImport(db);
  return last && waitedTooLong(last, now) ? { ...last, state: "failed", message: NOT_TAKEN } : last;
}

/**
 * The import a worker should do now. One that waited for two minutes is dropped instead: replacing the state of the
 * Studio hours after somebody asked for it, when the worker is back, would surprise everybody.
 */
export async function claimImport(db: Db, dir: string, now: Date): Promise<ImportState | null> {
  const present = await readImport(db);
  if (present?.state !== "requested" && present?.state !== "running") return null;
  return withBackupLock(db, async (tx) => {
    const found = await readImport(tx);
    const end = (message: string) =>
      putSetting(tx, IMPORT_KEY, {
        ...found,
        state: "failed",
        endedAt: now.toISOString(),
        message: `${message} ${UNCHANGED}`,
      });
    if (found?.state === "running" && !readMaintenance(dir))
      await end("The worker stopped during the import.");
    if (found?.state !== "requested") return null;
    if (waitedTooLong(found, now)) {
      await end(NOT_TAKEN);
      return null;
    }
    const running: ImportState = { ...found, state: "running" };
    await putSetting(tx, IMPORT_KEY, running);
    return running;
  });
}
