import { lt } from "drizzle-orm";
import type { Db } from "../db/client";
import { tasks } from "../db/schema";

/** Days a deleted task can be brought back. */
export const TASK_KEEP_DAYS = 30;

/** Deletes for good what was deleted longer ago than that. */
export async function cleanUpTasks(db: Db, now: Date): Promise<number> {
  const before = new Date(now.getTime() - TASK_KEEP_DAYS * 86_400_000);
  const gone = await db.delete(tasks).where(lt(tasks.deletedAt, before)).returning({ id: tasks.id });
  return gone.length;
}
