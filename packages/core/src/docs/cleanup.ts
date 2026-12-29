import { lt, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { docReaders, docs, docSteps } from "../db/schema";
import { cleanUpColumns } from "./table/change";

const DAY = 86_400_000;
export const DOC_KEEP = { deletedDays: 30, stepDays: 2, readerMinutes: 10 } as const;

/**
 * Deletes for good what was deleted 30 days ago, the private docs of members who left then, steps nobody waits for,
 * and what columns had that were deleted a day ago.
 */
export async function cleanUpDocs(db: Db, now: Date): Promise<{ docs: number; steps: number }> {
  const before = (ms: number) => new Date(now.getTime() - ms);
  const month = before(DOC_KEEP.deletedDays * DAY);
  const gone = await db
    .delete(docs)
    .where(or(lt(docs.deletedAt, month), lt(docs.ownerLeftAt, month)))
    .returning({ id: docs.id });
  const steps = await db.delete(docSteps).where(lt(docSteps.createdAt, before(DOC_KEEP.stepDays * DAY)));
  await cleanUpColumns(db, now);
  await db.delete(docReaders).where(lt(docReaders.seenAt, before(DOC_KEEP.readerMinutes * 60_000)));
  return { docs: gone.length, steps: steps.count };
}
