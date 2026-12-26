import { sql } from "drizzle-orm";
import type { Db } from "../db/client";

/** Entries are kept at least this long (specs/activity-log, "Log is append-only"). */
export const RETENTION_DAYS = 365;
const DAY_MS = 86_400_000;

/** Entries older than this instant may be pruned; younger ones never. */
export function retentionCutoff(now: Date): Date {
  return new Date(now.getTime() - RETENTION_DAYS * DAY_MS);
}

/** The one rule any prune job must ask before removing an entry. */
export function isPrunable(entryAt: Date, now: Date): boolean {
  return entryAt.getTime() < retentionCutoff(now).getTime();
}

export type RetentionReport = {
  ok: boolean;
  /** Triggers that make the table append-only, by name; empty when someone removed them. */
  missing: string[];
  oldestEntryAt: Date | null;
};

const REQUIRED_TRIGGERS = ["activity_log_no_update_delete", "activity_log_no_truncate"];

/**
 * Checks that the protection which keeps entries is still in place. No job deletes entries: the database
 * refuses UPDATE, DELETE and TRUNCATE, so everything younger than a year (and older) stays. If a migration
 * or a person removed a trigger, `ok` is false and `missing` names it.
 */
export async function checkActivityRetention(db: Pick<Db, "execute">): Promise<RetentionReport> {
  const triggers = (await db.execute(
    sql`select tgname from pg_trigger where tgrelid = 'activity_log'::regclass and not tgisinternal`,
  )) as unknown as { tgname: string }[];
  const present = new Set(Array.from(triggers, (t) => t.tgname));
  const missing = REQUIRED_TRIGGERS.filter((t) => !present.has(t));
  const oldest = (await db.execute(sql`select min(at) as oldest from activity_log`)) as unknown as {
    oldest: Date | string | null;
  }[];
  return {
    ok: missing.length === 0,
    missing,
    oldestEntryAt: oldest[0]?.oldest ? new Date(oldest[0].oldest) : null,
  };
}
