import { and, asc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "../../db/client";
import { docs, docTables } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { mayWriteDocs, readableDocs } from "../access";

/** A row of a table in the Calendar (design.md, D24). */
export type RowDay = {
  id: string;
  title: string;
  day: string;
  table: { id: string; title: string };
  /** The column the day is in, for moving the row to another one. */
  column: string;
  locked: boolean;
};
export type RowDays = {
  rows: RowDay[];
  /** Rows of these days that are not in the answer, because there are too many. */
  more: number;
  /** Tables of this member that show their rows in the Calendar. */
  tables: number;
};

/** Two dozen on each day of a month. */
const MOST = 1_000;

/** The rows of every table with "Show in the Calendar" from one day to another, both included. */
export async function rowDays(
  db: Db,
  session: GuardSession,
  { from, to }: { from: string; to: string },
): Promise<RowDays> {
  if (!mayWriteDocs(session)) return { rows: [], more: 0, tables: 0 };
  // The column may have been deleted or changed to another kind since. One question for all tables, however many.
  const shows = sql`${docTables.columns} @> jsonb_build_array(jsonb_build_object('id', ${docTables.calendarColumn}, 'kind', 'date'))`;
  const [counted] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(docs)
    .innerJoin(docTables, eq(docTables.docId, docs.id))
    .where(and(isNotNull(docTables.calendarColumn), shows, readableDocs(session)));
  if (counted!.n === 0) return { rows: [], more: 0, tables: 0 };
  const table = alias(docs, "in_table");
  const day = sql<string>`((${docs.values} ->> ${docTables.calendarColumn}) collate "C")`;
  const found = await db
    .select({
      id: docs.id,
      title: docs.title,
      day: day.as("day"),
      table: { id: table.id, title: table.title },
      column: sql<string>`${docTables.calendarColumn}`,
      locked: sql<boolean>`(${docs.lockedAt} is not null or ${table.lockedAt} is not null)`,
      all: sql<number>`count(*) over ()::int`,
    })
    .from(docs)
    .innerJoin(table, eq(table.id, docs.tableId))
    .innerJoin(docTables, eq(docTables.docId, table.id))
    .where(
      and(
        readableDocs(session),
        isNull(table.deletedAt),
        isNotNull(docTables.calendarColumn),
        shows,
        gte(day, from),
        lte(day, to),
      ),
    )
    .orderBy(sql`day`, asc(docs.title), asc(docs.id))
    .limit(MOST);
  return {
    rows: found.map(({ all: _, ...row }) => row),
    more: (found[0]?.all ?? 0) - found.length,
    tables: counted!.n,
  };
}
