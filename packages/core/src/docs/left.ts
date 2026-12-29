import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { docs } from "../db/schema";

/** How many docs these members keep for themselves. For whoever removes them, who learns nothing else about these. */
export async function privateDocCounts(
  db: Pick<Db, "select">,
  memberIds: readonly string[],
): Promise<Map<string, number>> {
  if (memberIds.length === 0) return new Map();
  const rows = await db
    .select({ memberId: docs.privateTo, n: sql<number>`count(*)::int` })
    .from(docs)
    .where(and(inArray(docs.privateTo, [...memberIds]), isNull(docs.deletedAt)))
    .groupBy(docs.privateTo);
  return new Map(rows.map((r) => [r.memberId!, r.n]));
}

/** Starts the 30 days after which the private docs of somebody who left are deleted, or ends them when they return. */
export async function markOwnerLeft(
  db: Pick<Db, "update">,
  memberId: string,
  leftAt: Date | null,
): Promise<void> {
  await db.update(docs).set({ ownerLeftAt: leftAt }).where(eq(docs.privateTo, memberId));
}
