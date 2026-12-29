import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { members } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";

/** What stands in the Calendar beside the posts. Each member can switch each of them off for themselves. */
export const CALENDAR_EXTRAS = ["rows", "tasks"] as const;
export type CalendarExtra = (typeof CALENDAR_EXTRAS)[number];

export const isCalendarExtra = (value: unknown): value is CalendarExtra =>
  (CALENDAR_EXTRAS as readonly unknown[]).includes(value);

export async function calendarHides(
  db: Pick<Db, "select">,
  { member }: Pick<GuardSession, "member">,
): Promise<CalendarExtra[]> {
  const [row] = await db
    .select({ hides: members.calendarHides })
    .from(members)
    .where(eq(members.id, member.id));
  return (row?.hides ?? []).filter(isCalendarExtra);
}

export async function showInMyCalendar(
  db: Pick<Db, "update">,
  { member }: Pick<GuardSession, "member">,
  extra: CalendarExtra,
  on: boolean,
): Promise<void> {
  const without = sql`array_remove(${members.calendarHides}, ${extra}::text)`;
  await db
    .update(members)
    .set({ calendarHides: on ? without : sql`array_append(${without}, ${extra}::text)` })
    .where(eq(members.id, member.id));
}
