import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ListObjectsV2Command, GetObjectCommand } from "@aws-sdk/client-s3";
import { isNull } from "drizzle-orm";
import { backupName, isSafeKey, parseBackupName, planRetention, type Limits, type Stored } from "./plan";
import { createDb } from "../db/client";
import { media } from "../db/schema";
import { s3Client, type ObjectStore, type StorageConfig } from "../media/storage";

/**
 * A backup on this server (spec backups). One run writes
 *   <dir>/postgres/studio-<stamp>.dump           a pg_dump custom-format dump of the whole database except the job queue
 *   <dir>/media/manifests/studio-<stamp>.manifest.json   the list of objects in the bucket at that moment
 *   <dir>/media/objects/<key> and media/types/<key>   every object ever listed with its content type, copied once
 * Removing backups takes the dump, the manifest and every object no remaining manifest lists.
 * Restore needs one dump and the manifest with the same or a later stamp (docs/backup-restore.md).
 */

export type BackupObject = { key: string; size: number; contentType: string };

/** What the backup needs from the bucket: list and read with content type, and write for a restore. */
export type BackupStore = {
  list(): Promise<{ key: string; size: number }[]>;
  read(key: string): Promise<{ bytes: Buffer; contentType: string }>;
  put: ObjectStore["put"];
};

export function createBackupStore(cfg: StorageConfig, objects: ObjectStore): BackupStore {
  const client = s3Client(cfg, cfg.endpoint);
  return {
    async list() {
      const found: { key: string; size: number }[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: cfg.bucket, ContinuationToken: token }),
        );
        for (const o of page.Contents ?? []) if (o.Key) found.push({ key: o.Key, size: o.Size ?? 0 });
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return found;
    },
    async read(key) {
      const out = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }));
      return {
        bytes: Buffer.from(await out.Body!.transformToByteArray()),
        contentType: out.ContentType ?? "application/octet-stream",
      };
    },
    put: (key, bytes, contentType) => objects.put(key, bytes, contentType),
  };
}

export type BackupDeps = {
  databaseUrl: string;
  dir: string;
  /** Null when no bucket is set up: the database is still backed up. */
  store: BackupStore | null;
  now?: () => Date;
  /** Folder of pg_dump and pg_restore when they are not on the PATH. */
  pgBin?: string;
  /** Stops the run, with its reason as the error. */
  signal?: AbortSignal;
};

export type BackupResult = {
  /** `studio-<stamp>`, the start of the file names. */
  name: string;
  dump: string;
  dumpBytes: number;
  manifest: string | null;
  objects: number;
  objectsCopied: number;
  /** The dump and every file it needs. */
  sizeBytes: number;
};

/** Connection settings as PG* variables, so the password never appears in a process list or a log line. */
export function pgEnv(databaseUrl: string): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl);
  return {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGCONNECT_TIMEOUT: "15",
  };
}

export function run(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "ignore", "pipe"], signal });
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => {
      if (err.length < 4000) err += chunk.toString();
    });
    child.on("error", (error) =>
      reject(signal?.aborted ? signal.reason : new Error(`${command} could not start: ${error.message}`)),
    );
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} failed with exit code ${code}: ${err.trim()}`)),
    );
  });
}

export const tool = (deps: { pgBin?: string }, name: string) => (deps.pgBin ? join(deps.pgBin, name) : name);

/** The folders inside the backup folder. */
export const folders = (dir: string) => ({
  dumps: join(dir, "postgres"),
  manifests: join(dir, "media", "manifests"),
  objects: join(dir, "media", "objects"),
  types: join(dir, "media", "types"),
});

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function exists(file: string, size: number): Promise<boolean> {
  try {
    return (await stat(file)).size === size;
  } catch {
    return false;
  }
}

async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const partial = `${file}.partial`;
  await writeFile(partial, data);
  await rename(partial, file);
}

/**
 * The Studio creates its bucket at the first upload, so before that there is nothing to copy. A missing bucket while the
 * database lists files is a wrong bucket name or a lost bucket: that still fails.
 */
async function listObjects(store: BackupStore, databaseUrl: string) {
  try {
    return await store.list();
  } catch (error) {
    if (!(error instanceof Error && error.name === "NoSuchBucket")) throw error;
    const handle = createDb(databaseUrl, 1);
    try {
      if ((await handle.db.$count(media, isNull(media.deletedAt))) > 0) throw error;
    } finally {
      await handle.sql.end({ timeout: 1 });
    }
    return [];
  }
}

const dumpOf = (dir: string, name: string) => join(folders(dir).dumps, `${name}.dump`);
const manifestOf = (dir: string, name: string) => join(folders(dir).manifests, `${name}.manifest.json`);

/** The files a backup on this server needs. Null when it was taken without files or is not there. */
export async function readManifest(dir: string, name: string): Promise<BackupObject[] | null> {
  const body = await readFile(manifestOf(dir, name), "utf8").catch(() => null);
  return body === null ? null : (JSON.parse(body) as { objects: BackupObject[] }).objects;
}

export async function runBackup(deps: BackupDeps): Promise<BackupResult> {
  const d = folders(deps.dir);
  await mkdir(d.dumps, { recursive: true });
  let now = deps.now?.() ?? new Date();
  // Two backups within one second would have the same name.
  while ((await names(d.dumps)).includes(backupName("dump", now))) now = new Date(now.getTime() + 1000);

  const dumpName = backupName("dump", now);
  const name = dumpName.replace(/\.dump$/, "");
  const dumpFile = join(d.dumps, dumpName);
  const partial = `${dumpFile}.partial`;
  try {
    // The job queue (schema pgboss) is not backed up: jobs are rebuilt from the tables on start.
    await run(
      tool(deps, "pg_dump"),
      ["--format=custom", "--no-owner", "--no-acl", "--exclude-schema=pgboss", `--file=${partial}`],
      pgEnv(deps.databaseUrl),
      deps.signal,
    );
    const files = deps.store ? await copyFiles(deps, deps.store) : null;
    if (files) {
      const manifest = { takenAt: now.toISOString(), objects: files.entries };
      await writeAtomic(manifestOf(deps.dir, name), JSON.stringify(manifest));
    }
    // The dump gets its name last: what is called studio-<stamp>.dump is complete, with its files.
    await rename(partial, dumpFile);
    const dumpBytes = (await stat(dumpFile)).size;
    return {
      name,
      dump: dumpName,
      dumpBytes,
      manifest: files ? backupName("manifest", now) : null,
      objects: files?.entries.length ?? 0,
      objectsCopied: files?.copied ?? 0,
      sizeBytes: dumpBytes + (files?.entries ?? []).reduce((sum, o) => sum + o.size, 0),
    };
  } catch (error) {
    await rm(partial, { force: true });
    await rm(manifestOf(deps.dir, name), { force: true });
    throw error;
  }
}

async function copyFiles(deps: BackupDeps, store: BackupStore) {
  const d = folders(deps.dir);
  const entries: BackupObject[] = [];
  let copied = 0;
  for (const item of await listObjects(store, deps.databaseUrl)) {
    deps.signal?.throwIfAborted();
    if (!isSafeKey(item.key)) continue;
    const file = join(d.objects, item.key);
    const typeFile = join(d.types, item.key);
    let contentType = "application/octet-stream";
    if (await exists(file, item.size)) {
      contentType = await readFile(typeFile, "utf8").catch(() => contentType);
    } else {
      const got = await store.read(item.key);
      contentType = got.contentType;
      await writeAtomic(file, got.bytes);
      await writeAtomic(typeFile, got.contentType);
      copied += 1;
    }
    entries.push({ key: item.key, size: item.size, contentType });
  }
  return { entries, copied };
}

/** The backups on this server with what each takes up, newest first. */
export async function localBackups(dir: string): Promise<Stored[]> {
  const found: Stored[] = [];
  for (const dump of (await listBackups(dir)).dumps) {
    const name = dump.replace(/\.dump$/, "");
    const { size } = await stat(dumpOf(dir, name));
    found.push({ name, dumpBytes: size, files: (await readManifest(dir, name)) ?? [] });
  }
  return found;
}

/** Removes backups from this server, then what no remaining one needs. Never call it while a backup runs. */
export async function removeLocal(dir: string, remove: string[]): Promise<void> {
  if (remove.length === 0) return;
  const d = folders(dir);
  for (const name of remove) await rm(dumpOf(dir, name), { force: true });
  for (const file of await names(d.dumps))
    if (file.endsWith(".partial")) await rm(join(d.dumps, file), { force: true });

  const dumps = new Set(await names(d.dumps));
  const wanted = new Set<string>();
  for (const file of await names(d.manifests)) {
    const name = file.replace(/\.manifest\.json$/, "");
    if (!parseBackupName(file)) continue;
    if (!dumps.has(`${name}.dump`)) await rm(join(d.manifests, file), { force: true });
    else for (const o of (await readManifest(dir, name)) ?? []) wanted.add(o.key);
  }
  for (const file of await walk(d.objects)) {
    const key = file.slice(d.objects.length + 1);
    if (wanted.has(key)) continue;
    await rm(file, { force: true });
    await rm(join(d.types, key), { force: true });
  }
}

/** Applies the limits on this server and returns the names that went. `spared` is the backup that was just taken. */
export async function pruneLocal(dir: string, limits: Limits, now: Date, spared?: string): Promise<string[]> {
  const { remove } = planRetention(await localBackups(dir), limits, now, spared);
  const gone = remove.map((b) => b.name);
  await removeLocal(dir, gone);
  return gone;
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

/** Backups on disk, newest first. */
export async function listBackups(dir: string): Promise<{ dumps: string[]; manifests: string[] }> {
  const d = folders(dir);
  const newestFirst = (list: string[]) =>
    list
      .filter((n) => parseBackupName(n))
      .sort((a, b) => parseBackupName(b)!.at.getTime() - parseBackupName(a)!.at.getTime());
  return { dumps: newestFirst(await names(d.dumps)), manifests: newestFirst(await names(d.manifests)) };
}
