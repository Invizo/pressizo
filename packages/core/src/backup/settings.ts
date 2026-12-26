import { inArray } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { backupStorages, settings } from "../db/schema";
import type { Limits } from "./plan";
import { dailyInZone, parseFrequency } from "./schedule";

/** Who did it, for the activity log. */
export type BackupActor = { memberId: string; email: string; name: string; ip: string | null };

export type BackupSettings = {
  enabled: boolean;
  frequency: string;
  timeoutSeconds: number;
  s3Enabled: boolean;
  storageIds: string[];
  /** `delete`: the copy on this server goes once every selected storage has a complete one. */
  localCopy: "keep" | "delete";
  local: Limits;
  s3: Limits;
};

export const BACKUP_KEY = "backup";
/** Scheduled moments up to this one are done with: run, skipped because another backup ran, or before the schedule was set. */
export const HANDLED_KEY = "backup.handled_until";

export type BackupStart = { zone: string; retentionDays: number; now?: () => Date };
type Tx = Pick<Db, "select" | "insert">;

export async function putSetting(
  db: Pick<Db, "insert">,
  key: string,
  value: unknown,
  updatedBy: string | null = null,
): Promise<void> {
  const row = { value, updatedBy, updatedAt: new Date() };
  await db
    .insert(settings)
    .values({ key, ...row })
    .onConflictDoUpdate({ target: settings.key, set: row });
}

/**
 * The backup settings. The first call writes them, so that a Studio in use keeps the nightly moment it had before this
 * page existed (02:30 UTC), written in the clock of its workspace, and BACKUP_RETENTION_DAYS as the days to keep.
 */
export async function readBackupSettings(
  db: Tx,
  start: BackupStart,
): Promise<BackupSettings & { handledUntil: Date }> {
  const read = async () => {
    const rows = await db
      .select({ key: settings.key, value: settings.value })
      .from(settings)
      .where(inArray(settings.key, [BACKUP_KEY, HANDLED_KEY]));
    const of = (key: string) => rows.find((r) => r.key === key)?.value;
    const [value, handled] = [of(BACKUP_KEY), of(HANDLED_KEY)];
    return value && typeof handled === "string"
      ? { ...(value as BackupSettings), handledUntil: new Date(handled) }
      : null;
  };
  const stored = await read();
  if (stored) return stored;
  const now = start.now?.() ?? new Date();
  const first: BackupSettings = {
    enabled: true,
    frequency: dailyInZone(2, 30, start.zone, now),
    timeoutSeconds: 3600,
    s3Enabled: false,
    storageIds: [],
    localCopy: "keep",
    local: { count: 0, days: start.retentionDays, gigabytes: 0 },
    s3: { count: 0, days: start.retentionDays, gigabytes: 0 },
  };
  await db
    .insert(settings)
    .values([
      { key: BACKUP_KEY, value: first },
      { key: HANDLED_KEY, value: now.toISOString() },
    ])
    .onConflictDoNothing();
  return (await read())!;
}

export type FieldErrors = Record<string, string>;
export type SaveResult = { ok: true; settings: BackupSettings } | { ok: false; fields: FieldErrors };

export const FREQUENCY_HELP =
  "A cron expression with five fields, or every_minute, hourly, daily, weekly, monthly, yearly.";

const numberIn = (value: unknown, min: number, max: number, whole = true): number | null => {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return n >= min && n <= max && (!whole || Number.isInteger(n)) ? n : null;
};

function limitsFrom(value: unknown, prefix: string, fields: FieldErrors): Limits {
  const given = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const one = (key: keyof Limits, max: number, whole: boolean) => {
    const n = numberIn(given[key], 0, max, whole);
    if (n === null)
      fields[`${prefix}.${key}`] = `Enter a ${whole ? "whole number" : "number"} from 0 to ${max}.`;
    return n ?? 0;
  };
  return {
    count: one("count", 10_000, true),
    days: one("days", 36_500, true),
    gigabytes: one("gigabytes", 1_000_000, false),
  };
}

/** Changes one part of the settings. Nothing is saved when a value is wrong. */
export async function saveBackupSettings(
  db: Db,
  actor: BackupActor,
  body: Record<string, unknown>,
  start: BackupStart,
): Promise<SaveResult> {
  return db.transaction(async (tx) => {
    const { handledUntil: _, ...now } = await readBackupSettings(tx, start);
    const next: BackupSettings = { ...now };
    const fields: FieldErrors = {};
    const known = new Set((await tx.select({ id: backupStorages.id }).from(backupStorages)).map((s) => s.id));

    if ("enabled" in body) next.enabled = body.enabled === true;
    if ("frequency" in body) {
      const frequency = typeof body.frequency === "string" ? parseFrequency(body.frequency) : null;
      if (frequency) next.frequency = frequency;
      else fields.frequency = FREQUENCY_HELP;
    }
    if ("timeoutSeconds" in body) {
      const seconds = numberIn(body.timeoutSeconds, 60, 36_000);
      if (seconds === null) fields.timeoutSeconds = "Enter a whole number from 60 to 36000.";
      else next.timeoutSeconds = seconds;
    }
    if ("storageIds" in body) {
      const ids = Array.isArray(body.storageIds) ? body.storageIds : [];
      next.storageIds = [...new Set(ids.filter((id): id is string => known.has(id as string)))];
    }
    if ("localCopy" in body) next.localCopy = body.localCopy === "delete" ? "delete" : "keep";
    if ("s3Enabled" in body) next.s3Enabled = body.s3Enabled === true;
    if (next.s3Enabled && next.storageIds.length === 0)
      fields.storageIds = "Select at least one storage, or disable S3.";
    if ("local" in body) next.local = limitsFrom(body.local, "local", fields);
    if ("s3" in body) next.s3 = limitsFrom(body.s3, "s3", fields);
    if (Object.keys(fields).length > 0) return { ok: false as const, fields };

    await putSetting(tx, BACKUP_KEY, next, actor.memberId);
    // A schedule that was just set starts with its next moment, not with one that has passed.
    if ("enabled" in body || "frequency" in body)
      await putSetting(tx, HANDLED_KEY, (start.now?.() ?? new Date()).toISOString());
    const changed = (Object.keys(next) as (keyof BackupSettings)[]).filter(
      (key) => JSON.stringify(next[key]) !== JSON.stringify(now[key]),
    );
    if (changed.length > 0)
      await record(tx, {
        action: "backup.settings_changed",
        memberId: actor.memberId,
        actorEmail: actor.email,
        actorName: actor.name,
        ip: actor.ip,
        details: Object.fromEntries(changed.map((key) => [key, next[key]])),
      });
    return { ok: true as const, settings: next };
  });
}
