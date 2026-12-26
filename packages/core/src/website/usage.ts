import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { websiteKeyCounts, websiteKeys } from "../db/schema";
import { logger } from "../logging/logger";

/** How often keys are used. Counted in memory and written together, so that no request waits for a write of its own. */

export const FLUSH_MS = 30_000;
const STEP_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const KEEP_DAYS = 30;

type Count = { keyId: string; at: number; answered: number; refused: number; last: number };

export class UsageMeter {
  private counts = new Map<string, Count>();
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<void> | null = null;

  /** Without a database nothing is written on its own; tests call `flush`. */
  constructor(private readonly db: Db | null = null) {}

  add(keyId: string, kind: "answered" | "refused", now: number): void {
    const at = Math.floor(now / STEP_MS) * STEP_MS;
    const name = `${keyId}|${at}`;
    const count = this.counts.get(name) ?? { keyId, at, answered: 0, refused: 0, last: now };
    count[kind]++;
    count.last = Math.max(count.last, now);
    this.counts.set(name, count);
    if (this.db && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush(this.db!);
      }, FLUSH_MS);
      this.timer.unref();
    }
  }

  /** Writes what has come together. What could not be written stays for the next time. */
  flush(db: Db): Promise<void> {
    this.writing = (this.writing ?? Promise.resolve()).then(() => this.write(db));
    return this.writing;
  }

  private async write(db: Db): Promise<void> {
    const taken = [...this.counts.values()];
    if (taken.length === 0) return;
    this.counts = new Map();
    try {
      await db.transaction(async (tx) => {
        await tx
          .insert(websiteKeyCounts)
          .values(taken.map((c) => ({ ...c, at: new Date(c.at) })))
          .onConflictDoUpdate({
            target: [websiteKeyCounts.keyId, websiteKeyCounts.at],
            set: {
              answered: sql`${websiteKeyCounts.answered} + excluded.answered`,
              refused: sql`${websiteKeyCounts.refused} + excluded.refused`,
            },
          });
        const last = new Map<string, number>();
        for (const c of taken) last.set(c.keyId, Math.max(last.get(c.keyId) ?? 0, c.last));
        for (const [keyId, at] of last) {
          const used = new Date(at).toISOString();
          await tx
            .update(websiteKeys)
            .set({ lastUsedAt: sql`greatest(coalesce(${websiteKeys.lastUsedAt}, ${used}), ${used})` })
            .where(eq(websiteKeys.id, keyId));
        }
      });
    } catch (error) {
      logger().error({ event: "website.usage_not_written", err: error }, "website usage was not written");
      // Only for as long as it can still be shown: a database that is away for days must not fill the memory.
      const oldest = Math.max(...taken.map((c) => c.at)) - DAY_MS;
      for (const c of taken) {
        if (c.at < oldest) continue;
        const now = this.counts.get(`${c.keyId}|${c.at}`);
        this.counts.set(
          `${c.keyId}|${c.at}`,
          now
            ? {
                ...now,
                answered: now.answered + c.answered,
                refused: now.refused + c.refused,
                last: Math.max(now.last, c.last),
              }
            : c,
        );
      }
    }
  }
}

export type KeyNumbers = { answered: number; refused: number; refusedLastHour: number };

/** The last 24 hours of each key, and how much of it was refused in the last hour. Keys without requests are left out. */
export async function keyNumbers(
  db: Pick<Db, "select">,
  keyIds: readonly string[],
  now: Date,
): Promise<Map<string, KeyNumbers>> {
  if (keyIds.length === 0) return new Map();
  const hour = new Date(now.getTime() - HOUR_MS).toISOString();
  const rows = await db
    .select({
      keyId: websiteKeyCounts.keyId,
      answered: sql<number>`sum(${websiteKeyCounts.answered})::int`,
      refused: sql<number>`sum(${websiteKeyCounts.refused})::int`,
      refusedLastHour: sql<number>`coalesce(sum(${websiteKeyCounts.refused}) filter (where ${websiteKeyCounts.at} > ${hour}), 0)::int`,
    })
    .from(websiteKeyCounts)
    .where(
      and(
        inArray(websiteKeyCounts.keyId, [...keyIds]),
        gte(websiteKeyCounts.at, new Date(now.getTime() - DAY_MS)),
      ),
    )
    .groupBy(websiteKeyCounts.keyId);
  return new Map(rows.map(({ keyId, ...numbers }) => [keyId, numbers]));
}

/** Runs in the worker. */
export async function cleanUpWebsiteCounts(db: Db, now: Date): Promise<number> {
  const rows = await db
    .delete(websiteKeyCounts)
    .where(lt(websiteKeyCounts.at, new Date(now.getTime() - KEEP_DAYS * DAY_MS)))
    .returning({ keyId: websiteKeyCounts.keyId });
  return rows.length;
}
