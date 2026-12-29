import { addDays, monthGrid, parseDay } from "../../calendar/days";
import type { Db } from "../../db/client";
import type { GuardSession } from "../../rbac/authorize";
import {
  boardRows,
  calendarRows,
  listRows,
  tableStamp,
  type BoardPage,
  type CalendarPage,
  type RowsAsked,
  type RowsPage,
} from "./rows";
import { getTable, type TableInfo } from "./tables";
import { isMonth } from "../schema";

/** What a page shows of a table: its columns and views, and the rows of one view as that kind of view needs them. */
export type TableLook = { table: TableInfo; view: string; stamp: string } & (
  | ({ kind: "rows" } & RowsPage)
  | ({ kind: "board" } & BoardPage)
  | ({ kind: "calendar"; month: string } & CalendarPage)
  /** A board or a calendar whose column was deleted. */
  | { kind: "column_needed" }
);

export type LookAsked = Omit<RowsAsked, "filters" | "sort"> & {
  /** Only this column of a board; null for the rows without a value. */
  group?: string | null;
  /** "2027-01". The one of today when absent. */
  month?: string | null;
};

export async function lookAt(
  db: Db,
  session: GuardSession,
  tableId: string,
  input: LookAsked,
): Promise<TableLook | null> {
  // Read before the rows: a change between the two is seen by the next question, and never missed.
  const stamp = await tableStamp(db, session, tableId);
  const table = stamp === null ? null : await getTable(db, session, tableId);
  if (stamp === null || !table) return null;
  const view = table.views.find((v) => v.id === input.view) ?? table.views[0]!;
  const asked = { ...input, view: view.id };
  const base = { table, view: view.id, stamp };
  if (view.kind === "board") {
    const page = await boardRows(db, session, tableId, asked);
    return page ? { ...base, kind: "board", ...page } : { ...base, kind: "column_needed" };
  }
  if (view.kind === "calendar") {
    const month = isMonth(input.month) ? input.month : (parseDay(input.today) ?? "2000-01-01").slice(0, 7);
    const days = monthGrid(`${month}-01`);
    const page = await calendarRows(db, session, tableId, {
      ...asked,
      from: days[0]!,
      to: addDays(days.at(-1)!, 1),
    });
    return page ? { ...base, kind: "calendar", month, ...page } : { ...base, kind: "column_needed" };
  }
  const page = await listRows(db, session, tableId, asked);
  return page && { ...base, kind: "rows", ...page };
}
