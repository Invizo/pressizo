import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isSafeKey, parseBackupName } from "./plan";
import { folders, listBackups, pgEnv, run, tool, type BackupObject, type BackupStore } from "./run";

export type RestoreDeps = {
  /** An empty database to restore into. */
  databaseUrl: string;
  dir: string;
  /** A dump name from listBackups; the newest when omitted. */
  dump?: string;
  /** A manifest name; the one taken together with the dump (same stamp) or the nearest later one when omitted. */
  manifest?: string;
  store: BackupStore | null;
  pgBin?: string;
};

/** Reads a dump into a database. Everything or nothing: an error leaves the database as it was. */
export const readDump = (deps: { databaseUrl: string; pgBin?: string }, file: string): Promise<void> =>
  run(
    tool(deps, "pg_restore"),
    [
      "--clean",
      "--if-exists",
      "--no-owner",
      "--no-acl",
      "--exit-on-error",
      "--single-transaction",
      `--dbname=${decodeURIComponent(new URL(deps.databaseUrl).pathname.slice(1))}`,
      file,
    ],
    pgEnv(deps.databaseUrl),
  );

export type RestoreResult = { dump: string; manifest: string | null; objectsRestored: number };

export async function restoreBackup(deps: RestoreDeps): Promise<RestoreResult> {
  const d = folders(deps.dir);
  const found = await listBackups(deps.dir);
  const dump = deps.dump ?? found.dumps[0];
  if (!dump || !found.dumps.includes(dump)) throw new Error("There is no such dump in the backup folder.");
  await readDump(deps, join(d.dumps, dump));

  let manifestName: string | null = null;
  let restored = 0;
  if (deps.store) {
    const at = parseBackupName(dump)!.at.getTime();
    manifestName =
      deps.manifest ??
      [...found.manifests].reverse().find((m) => parseBackupName(m)!.at.getTime() >= at) ??
      found.manifests[0] ??
      null;
    if (manifestName) {
      const body = JSON.parse(await readFile(join(d.manifests, manifestName), "utf8")) as {
        objects: BackupObject[];
      };
      for (const o of body.objects) {
        if (!isSafeKey(o.key)) continue;
        await deps.store.put(o.key, await readFile(join(d.objects, o.key)), o.contentType);
        restored += 1;
      }
    }
  }
  return { dump, manifest: manifestName, objectsRestored: restored };
}
