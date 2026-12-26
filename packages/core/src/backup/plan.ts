/** Pure rules of the backup job: file names, which backups to keep, which object keys are safe. */

const DAY_MS = 24 * 60 * 60 * 1000;
export type BackupKind = "dump" | "manifest";

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

export function stampOf(at: Date): string {
  return (
    `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}` +
    `-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`
  );
}

export function backupName(kind: BackupKind, at: Date): string {
  return `studio-${stampOf(at)}.${kind === "dump" ? "dump" : "manifest.json"}`;
}

const NAME = /^studio-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.(dump|manifest\.json)$/;

export function parseBackupName(name: string): { kind: BackupKind; at: Date } | null {
  const m = NAME.exec(name);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, ext] = m;
  return {
    kind: ext === "dump" ? "dump" : "manifest",
    at: new Date(Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!)),
  };
}

/** The moment in the name of a backup, `studio-<stamp>`. */
export const momentOf = (name: string): Date | null => parseBackupName(`${name}.dump`)?.at ?? null;

/** 0 means no limit. */
export type Limits = { count: number; days: number; gigabytes: number };
/** One complete backup at one place: the size of its dump and the files it lists. */
export type Stored = { name: string; dumpBytes: number; files: { key: string; size: number }[] };

/**
 * Which backups to remove at one place. Each limit works by itself, the oldest go first, and `spared` always stays: the
 * newest successful backup, which is the newest of the list when nothing else is named.
 * Files are stored once for all backups, so for the storage limit a file counts with the newest backup that lists it.
 */
export function planRetention<T extends Stored>(
  backups: T[],
  limits: Limits,
  now: Date,
  spared?: string,
): { keep: T[]; remove: T[] } {
  const at = (b: T) => momentOf(b.name)?.getTime() ?? 0;
  const cutoff = now.getTime() - limits.days * DAY_MS;
  const counted = new Set<string>();
  const keep: T[] = [];
  const remove: T[] = [];
  let bytes = 0;
  let full = false;
  [...backups]
    .sort((a, b) => at(b) - at(a))
    .forEach((b, index) => {
      bytes += b.dumpBytes;
      for (const f of b.files) if (!counted.has(f.key)) bytes += f.size;
      for (const f of b.files) counted.add(f.key);
      full ||= limits.gigabytes > 0 && bytes > limits.gigabytes * 1e9;
      const over = full || (limits.count > 0 && index >= limits.count) || (limits.days > 0 && at(b) < cutoff);
      (over && (spared ? b.name !== spared : index > 0) ? remove : keep).push(b);
    });
  return { keep, remove };
}

/** A key from the bucket is written to disk under the backup folder, so it must not be able to climb out of it. */
export function isSafeKey(key: string): boolean {
  if (!key || key.startsWith("/") || key.includes("\0") || key.includes("\\")) return false;
  return key.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}
