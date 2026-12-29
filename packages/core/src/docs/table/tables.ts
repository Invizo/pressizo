import { and, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { docs, docTables } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { readableDocs } from "../access";
import { createDoc, isDocId, type DocRow, type NewDoc, type SaveOptions } from "../docs";
import { DOC_MESSAGES, fail, type DocFailure } from "../messages";
import { newColumnId, type Column } from "./columns";
import { heldView, type View } from "./views";

/** A table is a doc with columns and views. Whoever may open the doc may work with the table. */
export type TableRecord = {
  doc: DocRow;
  columns: Column[];
  views: View[];
  removed: RemovedColumn[];
  calendarColumn: string | null;
  revision: number;
};

/** A column that was deleted or changed to another kind. Its values stay in the rows until the worker clears them. */
export type RemovedColumn = {
  column: Column;
  /** Where it stood. */
  at: number;
  /** When, as ISO. */
  on: string;
  /** The column with the new kind that stands in its place. */
  now?: string;
  /** What the views did with it. */
  views: { id: string; hidden: boolean; part: Partial<Pick<View, "filters" | "sort" | "group" | "date">> }[];
  calendar?: boolean;
  /** Of a column with rows of another table: the column there, which went with it. */
  other?: { column: Column; at: number; views: RemovedColumn["views"] };
};

export type TableInfo = {
  id: string;
  title: string;
  columns: Column[];
  views: View[];
  calendarColumn: string | null;
  revision: number;
  locked: boolean;
  privateToMe: boolean;
};

export const tableGone = (): DocFailure => fail(404, "not_found", DOC_MESSAGES.tableGone);
export const tableLocked = (): DocFailure => fail(409, "locked", DOC_MESSAGES.tableLocked);

/** A table the member may open. `hold` lets nobody else change it until the transaction ends. */
export async function readTable(
  db: Pick<Db, "select">,
  session: GuardSession,
  id: string,
  hold?: "update" | "share",
): Promise<TableRecord | null> {
  if (!isDocId(id)) return null;
  const query = db
    .select({ doc: docs, table: docTables })
    .from(docs)
    .innerJoin(docTables, eq(docTables.docId, docs.id))
    .where(and(eq(docs.id, id), readableDocs(session)));
  const [found] = hold ? await query.for(hold, { of: docTables }) : await query;
  if (!found) return null;
  const { doc, table } = found;
  const columns = table.columns as Column[];
  return {
    doc,
    columns,
    views: (table.views as View[]).map((view) => heldView(view, columns)),
    removed: table.removed as RemovedColumn[],
    calendarColumn: columns.some((c) => c.id === table.calendarColumn && c.kind === "date")
      ? table.calendarColumn
      : null,
    revision: table.revision,
  };
}

export const tableInfo = ({ doc, columns, views, calendarColumn, revision }: TableRecord): TableInfo => ({
  id: doc.id,
  title: doc.title,
  columns,
  views,
  calendarColumn,
  revision,
  locked: doc.lockedAt !== null,
  privateToMe: doc.privateTo !== null,
});

export async function getTable(db: Db, session: GuardSession, id: string): Promise<TableInfo | null> {
  const found = await readTable(db, session, id);
  return found ? tableInfo(found) : null;
}

export const newView = (kind: View["kind"], name: string): View => ({
  id: newColumnId(),
  kind,
  name,
  hidden: [],
  filters: [],
  sort: null,
  group: null,
  date: null,
});

export type NewTable = NewDoc & {
  /** Made inside the text of its parent, which shows it. */
  inText?: boolean;
  columns?: Column[];
  views?: View[];
};

export async function createTable(
  db: Pick<Db, "transaction">,
  session: GuardSession,
  { inText = false, columns = [], views, ...input }: NewTable,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | DocFailure> {
  return db.transaction(async (tx) => {
    const made = await createDoc(tx, session, input, options);
    if (!made.ok) return made;
    await tx
      .insert(docTables)
      .values({ docId: made.id, inText, columns, views: views ?? [newView("table", "Table")] });
    return made;
  });
}
