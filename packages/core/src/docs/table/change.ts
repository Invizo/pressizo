import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../db/client";
import { docRowLinks, docs, docTables } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { holdTree, recordDoc, type SaveOptions, type Tx } from "../docs";
import { fail, type DocFailure } from "../messages";
import { docNames } from "../names";
import {
  canTurn,
  CHOICE_TONES,
  choicesFrom,
  COLUMN_KINDS,
  heldValue,
  newColumnId,
  TABLE_LIMITS,
  turnValue,
  valueWords,
  type CellValue,
  type Choice,
  type Column,
  type ColumnKind,
} from "./columns";
import {
  newView,
  readTable,
  tableGone,
  tableInfo,
  tableLocked,
  type RemovedColumn,
  type TableInfo,
  type TableRecord,
} from "./tables";
import { VIEW_WORDS } from "./words";
import {
  canGroup,
  canSort,
  columnOf,
  heldView,
  readFilters,
  VIEW_KINDS,
  viewsUsing,
  type View,
  type ViewKind,
} from "./views";

/**
 * Every change to the columns and views of a table. Each one names what it changes and is worked in at the server, so
 * two members who change different things at once both keep their work, and nobody sends a whole table back.
 */

const name = z.string().max(TABLE_LIMITS.name);
const id = z.string().regex(/^[a-z0-9]{8,16}$/);
const choice = z.object({ id: id.optional(), name, tone: z.enum(CHOICE_TONES).optional() });
const choices = z.array(choice).max(TABLE_LIMITS.choices);

export const TableChange = z.discriminatedUnion("do", [
  z.object({
    do: z.literal("add_column"),
    kind: z.enum(COLUMN_KINDS),
    name: name.optional(),
    choices: choices.optional(),
    /** For rows of another table: which one. */
    table: z.uuid().optional(),
    before: id.nullish(),
  }),
  z.object({
    do: z.literal("change_column"),
    column: id,
    name: name.optional(),
    /** All of them in their order. One with its number keeps its rows, also with another name. */
    choices: choices.optional(),
  }),
  z.object({ do: z.literal("turn_column"), column: id, kind: z.enum(COLUMN_KINDS) }),
  z.object({ do: z.literal("move_column"), column: id, before: id.nullable() }),
  z.object({ do: z.literal("delete_column"), column: id }),
  z.object({ do: z.literal("undo_column"), column: id }),
  z.object({
    do: z.literal("add_view"),
    kind: z.enum(VIEW_KINDS),
    name: name.optional(),
    /** The column a board or a calendar is made of; the first one that fits when absent. */
    column: id.optional(),
    /** Adds that column first. */
    make: z.enum(["choice", "person", "date"]).optional(),
  }),
  z.object({
    do: z.literal("change_view"),
    view: id,
    name: name.optional(),
    hidden: z.array(id).max(TABLE_LIMITS.columns).optional(),
    filters: z.array(z.unknown()).max(TABLE_LIMITS.filters).optional(),
    sort: z.object({ column: z.string(), down: z.boolean() }).nullable().optional(),
    column: id.optional(),
  }),
  z.object({ do: z.literal("move_view"), view: id, before: id.nullable() }),
  z.object({ do: z.literal("delete_view"), view: id }),
  z.object({ do: z.literal("show_in_calendar"), column: id.nullable() }),
]);
export type TableChange = z.infer<typeof TableChange>;

export type TableChanged = {
  ok: true;
  table: TableInfo;
  /** The column or view that was made. */
  made?: string;
  /** Rows that had a value in the column, and those of them that lose it. */
  held?: number;
  lost?: number;
  /** Names of the views that sorted, filtered or grouped by a column that is gone. */
  views?: string[];
  /** Send "undo_column" with this to take it back, for a day. */
  undo?: string;
};

export const CHANGE_MESSAGES = {
  notKnown: "This table does not know that change. Reload the page and try again.",
  columnGone: "That column does not exist any more. Reload the page.",
  viewGone: "That view does not exist any more. Reload the page.",
  nameNeeded: "Give it a name.",
  sameName: (it: string) => `There is a column called "${it}" already.`,
  sameView: (it: string) => `There is a view called "${it}" already.`,
  sameChoice: (it: string) => `"${it}" is there twice.`,
  columns: `A table has up to ${TABLE_LIMITS.columns} columns beside the name.`,
  views: `A table has up to ${TABLE_LIMITS.views} views.`,
  lastView: "A table needs at least one view.",
  board: "A board needs a column with one choice or a person.",
  calendar: "A calendar needs a column with dates.",
  turn: "A column of this kind cannot be changed into that one.",
  tooMany: `There are more than ${TABLE_LIMITS.choices} different values, too many for choices.`,
  filter: "A filter does not fit its column.",
  sort: "A view cannot be put in order by that column.",
  other: "Choose the other table.",
  otherSame: "Choose another table than this one.",
  otherPrivate:
    "One of these tables is only for you, and the team sees the other one. They cannot be linked.",
  otherLocked: "The other table of this column is locked. Unlock it first.",
  undoGone: "This cannot be undone any more.",
  calendarDate: "Only a column with dates can stand in the Calendar.",
} as const;

const KIND_NAMES: Record<ColumnKind, string> = {
  text: "Text",
  number: "Number",
  choice: "Status",
  choices: "Tags",
  person: "Person",
  date: "Date",
  tick: "Done",
  link: "Website",
  post: "Post",
  rows: "Rows",
};
/** What a new column with one choice starts with, so a board has something to move rows between. */
const FIRST_CHOICES: { name: string; tone: Choice["tone"] }[] = [
  { name: "To do", tone: "neutral" },
  { name: "In progress", tone: "info" },
  { name: "Done", tone: "ok" },
];

const tidy = (words: string) => words.trim().replace(/\s+/g, " ").slice(0, TABLE_LIMITS.name).trim();
const alike = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The name, or with a number behind it when another one has it. */
function freeName(wanted: string, taken: readonly string[]): string {
  if (!taken.some((t) => alike(t, wanted))) return wanted;
  for (let n = 2; ; n++) {
    const next = `${wanted.slice(0, TABLE_LIMITS.name - 4)} ${n}`;
    if (!taken.some((t) => alike(t, next))) return next;
  }
}
const columnNames = (columns: readonly Column[], but?: string) => [
  "Name",
  ...columns.filter((c) => c.id !== but).map((c) => c.name),
];

type State = Pick<TableRecord, "columns" | "views" | "removed" | "calendarColumn">;
type Said = Omit<TableChanged, "ok" | "table">;
/** What a change leaves, and what has to be said about it. `rows` runs after the check, not in a trial. */
type Step = { ok: true; next: State; said: Said; rows?: () => Promise<void>; entry?: string } | DocFailure;

const put = <T extends { id: string }>(list: readonly T[], one: T, before?: string | null): T[] => {
  const rest = list.filter((x) => x.id !== one.id);
  const at = before ? rest.findIndex((x) => x.id === before) : -1;
  return at < 0 ? [...rest, one] : [...rest.slice(0, at), one, ...rest.slice(at)];
};

function readChoices(
  given: readonly z.infer<typeof choice>[],
  known: readonly Choice[],
): { ok: true; choices: Choice[] } | DocFailure {
  const read: Choice[] = [];
  for (const one of given) {
    const words = tidy(one.name);
    if (!words) return fail(422, "name_needed", CHANGE_MESSAGES.nameNeeded);
    if (read.some((c) => alike(c.name, words)))
      return fail(409, "same_name", CHANGE_MESSAGES.sameChoice(words));
    const old = known.find((c) => c.id === one.id);
    read.push({ id: old?.id ?? newColumnId(), name: words, tone: one.tone ?? old?.tone ?? "neutral" });
  }
  return { ok: true, choices: read };
}

/**
 * Changes a table. With `trial` nothing is stored: the answer says how many values would be lost and which views
 * would change, so a form can ask before it does it.
 */
export async function changeTable(
  db: Db,
  session: GuardSession,
  tableId: string,
  change: TableChange,
  options: SaveOptions & { trial?: boolean } = {},
): Promise<TableChanged | DocFailure> {
  return db.transaction(async (tx) => {
    // One change at a time, also over two tables that are linked.
    await holdTree(tx);
    const table = await readTable(tx, session, tableId, "update");
    if (!table) return tableGone();
    if (table.doc.lockedAt) return tableLocked();
    const now = options.now ?? new Date();
    const step = await stepFor(tx, session, table, change, now, options.trial === true);
    if (!step.ok) return step;
    if (options.trial) return { ok: true as const, table: tableInfo(table), ...step.said };
    await step.rows?.();
    await save(tx, session, table.doc.id, step.next, now);
    if (step.entry) await recordDoc(tx, session, table.doc, step.entry, options);
    const after = await readTable(tx, session, tableId);
    return { ok: true as const, table: tableInfo(after!), ...step.said };
  });
}

async function save(tx: Tx, session: GuardSession, tableId: string, next: State, now: Date): Promise<void> {
  await tx
    .update(docTables)
    .set({
      columns: next.columns,
      views: next.views.map((view) => heldView(view, next.columns)),
      removed: next.removed,
      calendarColumn: next.calendarColumn,
      revision: sql`${docTables.revision} + 1`,
    })
    .where(eq(docTables.docId, tableId));
  await tx.update(docs).set({ updatedAt: now, updatedBy: session.member.id }).where(eq(docs.id, tableId));
}

async function stepFor(
  tx: Tx,
  session: GuardSession,
  table: TableRecord,
  change: TableChange,
  now: Date,
  trial: boolean,
): Promise<Step> {
  const { columns, views, removed, calendarColumn } = table;
  const state: State = { columns, views, removed, calendarColumn };
  const column =
    "column" in change && change.column ? columns.find((c) => c.id === change.column) : undefined;
  const view = "view" in change ? views.find((v) => v.id === change.view) : undefined;
  if ("view" in change && !view) return fail(409, "view_gone", CHANGE_MESSAGES.viewGone);
  if (change.do !== "undo_column" && "column" in change && change.column && !column)
    return fail(409, "column_gone", CHANGE_MESSAGES.columnGone);

  switch (change.do) {
    case "add_column":
      return addColumn(tx, session, table, change, now);
    case "change_column":
      return changeColumn(tx, table, column!, change);
    case "turn_column":
      return turnColumn(tx, session, table, column!, change.kind, now);
    case "move_column":
      return { ok: true, next: { ...state, columns: put(columns, column!, change.before) }, said: {} };
    case "delete_column":
      return deleteColumn(tx, table, column!, now, trial);
    case "undo_column":
      return undoColumn(tx, table, change.column, now);
    case "add_view":
      return addView(table, change);
    case "change_view":
      return changeView(table, view!, change);
    case "move_view":
      return { ok: true, next: { ...state, views: put(views, view!, change.before) }, said: {} };
    case "delete_view":
      if (views.length === 1) return fail(409, "last_view", CHANGE_MESSAGES.lastView);
      return { ok: true, next: { ...state, views: views.filter((v) => v !== view) }, said: {} };
    case "show_in_calendar":
      if (column && column.kind !== "date") return fail(422, "no_date", CHANGE_MESSAGES.calendarDate);
      return { ok: true, next: { ...state, calendarColumn: change.column }, said: {} };
  }
}

async function addColumn(
  tx: Tx,
  session: GuardSession,
  table: TableRecord,
  change: Extract<TableChange, { do: "add_column" }>,
  now: Date,
): Promise<Step> {
  const { columns } = table;
  if (columns.length >= TABLE_LIMITS.columns) return fail(409, "too_many", CHANGE_MESSAGES.columns);
  const given = tidy(change.name ?? "");
  if (given && columnNames(columns).some((n) => alike(n, given)))
    return fail(409, "same_name", CHANGE_MESSAGES.sameName(given));
  const column: Column = {
    id: newColumnId(),
    kind: change.kind,
    name: given || freeName(KIND_NAMES[change.kind], columnNames(columns)),
  };
  if (change.kind === "choice" || change.kind === "choices") {
    const read = readChoices(change.choices ?? (change.kind === "choice" ? FIRST_CHOICES : []), []);
    if (!read.ok) return read;
    column.choices = read.choices;
  }
  let rows: (() => Promise<void>) | undefined;
  if (change.kind === "rows") {
    if (!change.table) return fail(422, "table_needed", CHANGE_MESSAGES.other);
    if (change.table === table.doc.id) return fail(422, "same_table", CHANGE_MESSAGES.otherSame);
    const other = await readTable(tx, session, change.table, "update");
    if (!other) return tableGone();
    if (other.doc.privateTo !== table.doc.privateTo)
      return fail(409, "not_the_same_readers", CHANGE_MESSAGES.otherPrivate);
    if (other.doc.lockedAt) return fail(409, "locked", CHANGE_MESSAGES.otherLocked);
    if (other.columns.length >= TABLE_LIMITS.columns) return fail(409, "too_many", CHANGE_MESSAGES.columns);
    column.name = given || freeName(tidy(other.doc.title) || KIND_NAMES.rows, columnNames(columns));
    const link = newColumnId();
    Object.assign(column, { table: other.doc.id, link, side: "a" });
    const back: Column = {
      id: newColumnId(),
      kind: "rows",
      name: freeName(tidy(table.doc.title) || KIND_NAMES.rows, columnNames(other.columns)),
      table: table.doc.id,
      link,
      side: "b",
    };
    rows = () => save(tx, session, other.doc.id, { ...other, columns: [...other.columns, back] }, now);
  }
  return {
    ok: true,
    next: { ...table, columns: put(columns, column, change.before) },
    said: { made: column.id },
    rows,
  };
}

/** The values of every row, also of deleted ones, because those can come back. */
const everyValue = async (tx: Tx, tableId: string, column: string) => {
  const rows = await tx.execute<{ id: string; value: unknown; deleted: boolean }>(sql`
    select id, values -> ${column}::text as value, deleted_at is not null as deleted
    from docs where table_id = ${tableId} and values ->> ${column}::text is not null`);
  return [...rows];
};

async function changeColumn(
  tx: Tx,
  table: TableRecord,
  column: Column,
  change: Extract<TableChange, { do: "change_column" }>,
): Promise<Step> {
  const next: Column = { ...column };
  const said: Said = {};
  if (change.name !== undefined) {
    next.name = tidy(change.name);
    if (!next.name) return fail(422, "name_needed", CHANGE_MESSAGES.nameNeeded);
    if (columnNames(table.columns, column.id).some((n) => alike(n, next.name)))
      return fail(409, "same_name", CHANGE_MESSAGES.sameName(next.name));
  }
  if (change.choices && column.choices) {
    const read = readChoices(change.choices, column.choices);
    if (!read.ok) return read;
    next.choices = read.choices;
    // A choice that is taken away stays in the rows and counts as nothing there, so it can come back with "Undo".
    const gone = column.choices.filter((c) => !read.choices.some((r) => r.id === c.id)).map((c) => c.id);
    if (gone.length > 0) {
      const values = (await everyValue(tx, table.doc.id, column.id)).filter((v) => !v.deleted);
      said.held = values.length;
      said.lost = values.filter((v) =>
        [v.value].flat().some((one) => typeof one === "string" && gone.includes(one)),
      ).length;
    }
  }
  const columns = table.columns.map((c) => (c.id === column.id ? next : c));
  return { ok: true, next: { ...table, columns }, said };
}

/** Takes a column out of the views and notes what each did with it. */
function partsOf(views: readonly View[], column: string): RemovedColumn["views"] {
  return views
    .map((v) => {
      const filters = v.filters.filter((f) => f.column === column);
      return {
        id: v.id,
        hidden: v.hidden.includes(column),
        part: {
          ...(filters.length > 0 ? { filters } : {}),
          ...(v.sort?.column === column ? { sort: v.sort } : {}),
          ...(v.group === column ? { group: column } : {}),
          ...(v.date === column ? { date: column } : {}),
        },
      };
    })
    .filter((v) => v.hidden || Object.keys(v.part).length > 0);
}

async function turnColumn(
  tx: Tx,
  session: GuardSession,
  table: TableRecord,
  column: Column,
  kind: ColumnKind,
  now: Date,
): Promise<Step> {
  if (!canTurn(column.kind, kind)) return fail(422, "cannot_turn", CHANGE_MESSAGES.turn);
  const next: Column = { id: newColumnId(), kind, name: column.name };
  const rows = (await everyValue(tx, table.doc.id, column.id)).flatMap((r) => {
    const value = heldValue(column, r.value);
    return value === null ? [] : [{ ...r, value }];
  });
  const people = await namesOf(tx, session, column, rows);
  if (kind === "choice" || kind === "choices") {
    const found = column.choices ?? choicesFrom(rows.map((r) => valueWords(column, r.value, people)));
    if (!found) return fail(409, "too_many", CHANGE_MESSAGES.tooMany);
    next.choices = [...found];
  }
  const turned = rows.map((r) => ({ ...r, value: turnValue(column, next, r.value, people) }));
  const alive = turned.filter((r) => !r.deleted);
  const swap = (view: View): View => ({
    ...view,
    hidden: view.hidden.map((h) => (h === column.id ? next.id : h)),
    filters: view.filters.filter((f) => f.column !== column.id),
    sort:
      view.sort?.column === column.id
        ? canSort(kind)
          ? { ...view.sort, column: next.id }
          : null
        : view.sort,
    group: view.group === column.id ? (canGroup(kind) ? next.id : null) : view.group,
    date: view.date === column.id ? null : view.date,
  });
  const changed = table.views.filter(
    (v) =>
      v.filters.some((f) => f.column === column.id) ||
      (v.group === column.id && !canGroup(kind)) ||
      v.date === column.id,
  );
  return {
    ok: true,
    next: {
      columns: table.columns.map((c) => (c.id === column.id ? next : c)),
      views: table.views.map(swap),
      removed: [
        ...table.removed,
        {
          column,
          at: table.columns.indexOf(column),
          on: now.toISOString(),
          now: next.id,
          views: partsOf(table.views, column.id),
          calendar: table.calendarColumn === column.id,
        },
      ],
      calendarColumn: table.calendarColumn === column.id ? null : table.calendarColumn,
    },
    said: {
      made: next.id,
      held: alive.length,
      lost: alive.filter((r) => r.value === null).length,
      views: changed.map((v) => v.name),
      undo: column.id,
    },
    rows: () => writeValues(tx, next.id, turned),
    entry: "doc.column_turned",
  };
}

async function namesOf(
  tx: Tx,
  session: GuardSession,
  column: Column,
  rows: readonly { value: CellValue }[],
): Promise<Map<string, string>> {
  if (column.kind !== "person") return new Map();
  const people = [...new Set(rows.map((r) => r.value as string))];
  const nothing = { docs: [], blog: [], social: [], media: [], tables: [], ideas: [] };
  const names = await docNames(tx as unknown as Db, session, { people, ...nothing });
  return new Map(Object.entries(names.people).flatMap(([id, n]) => (n.state === "ok" ? [[id, n.name]] : [])));
}

async function writeValues(
  tx: Tx,
  column: string,
  rows: readonly { id: string; value: CellValue | null }[],
): Promise<void> {
  const given = rows.filter((r) => r.value !== null).map(({ id, value }) => ({ id, value }));
  if (given.length === 0) return;
  await tx.execute(sql`
    update docs set values = docs.values || jsonb_build_object(${column}::text, given.value)
    from jsonb_to_recordset(${JSON.stringify(given)}::jsonb) as given(id uuid, value jsonb)
    where docs.id = given.id`);
}

/** The table at the other end of a column with rows, held for a change, while the same members see both. */
async function otherEnd(tx: Tx, table: TableRecord, column: Column) {
  const [other] = await tx
    .select({ table: docTables, privateTo: docs.privateTo, lockedAt: docs.lockedAt })
    .from(docTables)
    .innerJoin(docs, eq(docs.id, docTables.docId))
    .where(eq(docTables.docId, column.table!))
    .for("update", { of: docTables });
  return other && other.privateTo === table.doc.privateTo ? other : null;
}

async function deleteColumn(
  tx: Tx,
  table: TableRecord,
  column: Column,
  now: Date,
  trial: boolean,
): Promise<Step> {
  const using = viewsUsing(table.views, column.id).map((v) => v.name);
  const entry: RemovedColumn = {
    column,
    at: table.columns.indexOf(column),
    on: now.toISOString(),
    views: partsOf(table.views, column.id),
    calendar: table.calendarColumn === column.id,
  };
  let held: number;
  if (column.kind === "rows") {
    // The other table has the same pairs. Its column goes with this one, also when that table is deleted.
    const other = await otherEnd(tx, table, column);
    if (other?.lockedAt) return fail(409, "locked", CHANGE_MESSAGES.otherLocked);
    const columns = (other?.table.columns ?? []) as Column[];
    const back = columns.find((c) => c.link === column.link);
    if (other && back) {
      const views = other.table.views as View[];
      entry.other = { column: back, at: columns.indexOf(back), views: partsOf(views, back.id) };
      if (!trial)
        await tx
          .update(docTables)
          .set({
            columns: columns.filter((c) => c !== back),
            revision: sql`${docTables.revision} + 1`,
          })
          .where(eq(docTables.docId, column.table!));
    }
    const here = column.side === "b" ? docRowLinks.b : docRowLinks.a;
    const [counted] = await tx
      .select({ n: sql<number>`count(distinct ${here})::int` })
      .from(docRowLinks)
      .where(eq(docRowLinks.link, column.link!));
    held = counted!.n;
  } else
    held = (await everyValue(tx, table.doc.id, column.id)).filter(
      (v) => !v.deleted && heldValue(column, v.value) !== null,
    ).length;
  return {
    ok: true,
    next: {
      columns: table.columns.filter((c) => c !== column),
      views: table.views,
      removed: [...table.removed, entry],
      calendarColumn: entry.calendar ? null : table.calendarColumn,
    },
    said: { held, lost: held, views: using, undo: column.id },
    entry: "doc.column_deleted",
  };
}

/** Gives a column back to the views, where they did not get another one since. */
function backInViews(views: readonly View[], entry: Pick<RemovedColumn, "column" | "views" | "now">): View[] {
  const free = (now: string | null) => now === null || now === entry.now;
  return views.map((view) => {
    const was = entry.views.find((v) => v.id === view.id);
    if (!was) return view;
    const { filters = [], sort, group, date } = was.part;
    return {
      ...view,
      hidden: was.hidden ? [...view.hidden.filter((h) => h !== entry.now), entry.column.id] : view.hidden,
      filters: [...view.filters.filter((f) => f.column !== entry.now), ...filters].slice(
        0,
        TABLE_LIMITS.filters,
      ),
      sort: sort && free(view.sort?.column ?? null) ? sort : view.sort,
      group: group && free(view.group) ? group : view.group,
      date: date && free(view.date) ? date : view.date,
    };
  });
}

/** The columns with one of them back in its place, with a number behind its name when another one has it now. */
function backInColumns(columns: readonly Column[], column: Column, at: number, instead?: string): Column[] {
  const rest = columns.filter((c) => c.id !== instead);
  const place = instead ? columns.findIndex((c) => c.id === instead) : at;
  const back = { ...column, name: freeName(column.name, columnNames(rest)) };
  const spot = place < 0 ? Math.min(at, rest.length) : Math.min(place, rest.length);
  return [...rest.slice(0, spot), back, ...rest.slice(spot)];
}

async function undoColumn(tx: Tx, table: TableRecord, columnId: string, now: Date): Promise<Step> {
  const entry = table.removed.find((r) => r.column.id === columnId);
  if (!entry) return fail(409, "undo_gone", CHANGE_MESSAGES.undoGone);
  const taken = table.columns.find((c) => c.id === entry.now);
  if (!taken && table.columns.length >= TABLE_LIMITS.columns)
    return fail(409, "too_many", CHANGE_MESSAGES.columns);
  let rows: (() => Promise<void>) | undefined;
  if (entry.other) {
    const found = await otherEnd(tx, table, entry.column);
    if (!found) return fail(409, "undo_gone", CHANGE_MESSAGES.undoGone);
    if (found.lockedAt) return fail(409, "locked", CHANGE_MESSAGES.otherLocked);
    const other = found.table;
    const back = entry.other;
    rows = async () => {
      await tx
        .update(docTables)
        .set({
          columns: backInColumns(other.columns as Column[], back.column, back.at),
          views: backInViews(other.views as View[], back),
          revision: sql`${docTables.revision} + 1`,
        })
        .where(eq(docTables.docId, other.docId));
    };
  }
  return {
    ok: true,
    next: {
      columns: backInColumns(table.columns, entry.column, entry.at, entry.now),
      views: backInViews(table.views, entry),
      // What it was in the meantime is cleared with the others.
      removed: [
        ...table.removed.filter((r) => r !== entry),
        ...(taken
          ? [{ column: taken, at: table.columns.indexOf(taken), on: now.toISOString(), views: [] }]
          : []),
      ],
      calendarColumn: entry.calendar && !table.calendarColumn ? entry.column.id : table.calendarColumn,
    },
    said: { made: entry.column.id },
    rows,
    entry: "doc.column_restored",
  };
}

const needs = (kind: ViewKind) =>
  kind === "board" ? canGroup : kind === "calendar" ? (k: ColumnKind) => k === "date" : null;

function addView(table: TableRecord, change: Extract<TableChange, { do: "add_view" }>): Step {
  if (table.views.length >= TABLE_LIMITS.views) return fail(409, "too_many", CHANGE_MESSAGES.views);
  const taken = table.views.map((v) => v.name);
  const given = tidy(change.name ?? "");
  if (given && taken.some((n) => alike(n, given)))
    return fail(409, "same_name", CHANGE_MESSAGES.sameView(given));
  const view = newView(change.kind, given || freeName(VIEW_WORDS[change.kind], taken));
  const fits = needs(change.kind);
  let columns = table.columns;
  if (fits) {
    const missing = () =>
      fail(409, "column_needed", change.kind === "board" ? CHANGE_MESSAGES.board : CHANGE_MESSAGES.calendar);
    let from = change.column
      ? columns.find((c) => c.id === change.column && fits(c.kind))
      : columns.find((c) => fits(c.kind));
    if (change.make) {
      if (!fits(change.make)) return missing();
      if (columns.length >= TABLE_LIMITS.columns) return fail(409, "too_many", CHANGE_MESSAGES.columns);
      from = {
        id: newColumnId(),
        kind: change.make,
        name: freeName(KIND_NAMES[change.make], columnNames(columns)),
        ...(change.make === "choice"
          ? { choices: FIRST_CHOICES.map((c) => ({ ...c, id: newColumnId() })) }
          : {}),
      };
      columns = [...columns, from];
    }
    if (!from) return missing();
    if (change.kind === "board") view.group = from.id;
    else view.date = from.id;
  }
  return {
    ok: true,
    next: { ...table, columns, views: [...table.views, view] },
    said: { made: view.id },
  };
}

function changeView(
  table: TableRecord,
  view: View,
  change: Extract<TableChange, { do: "change_view" }>,
): Step {
  const next: View = { ...view };
  if (change.name !== undefined) {
    next.name = tidy(change.name);
    if (!next.name) return fail(422, "name_needed", CHANGE_MESSAGES.nameNeeded);
    if (table.views.some((v) => v.id !== view.id && alike(v.name, next.name)))
      return fail(409, "same_name", CHANGE_MESSAGES.sameView(next.name));
  }
  if (change.hidden) next.hidden = [...new Set(change.hidden)];
  if (change.filters) {
    const filters = readFilters(table.columns, change.filters);
    if (!filters) return fail(422, "filter", CHANGE_MESSAGES.filter);
    next.filters = filters;
  }
  if (change.sort !== undefined) {
    const by = change.sort ? columnOf(table.columns, change.sort.column) : null;
    if (change.sort && (!by || !canSort(by.kind))) return fail(422, "sort", CHANGE_MESSAGES.sort);
    next.sort = change.sort;
  }
  if (change.column) {
    const from = table.columns.find((c) => c.id === change.column);
    if (!from || !needs(view.kind)?.(from.kind))
      return fail(
        409,
        "column_needed",
        view.kind === "board" ? CHANGE_MESSAGES.board : CHANGE_MESSAGES.calendar,
      );
    if (view.kind === "board") next.group = from.id;
    else next.date = from.id;
  }
  return {
    ok: true,
    next: { ...table, views: table.views.map((v) => (v.id === view.id ? next : v)) },
    said: {},
  };
}

const DAY = 86_400_000;

/** For the worker: clears the values of columns that were deleted or changed a day ago. */
export async function cleanUpColumns(db: Db, now: Date): Promise<number> {
  const old = new Date(now.getTime() - DAY).toISOString();
  const due = await db
    .select({ id: docTables.docId })
    .from(docTables)
    .where(
      sql`exists (select 1 from jsonb_array_elements(${docTables.removed}) r where r ->> 'on' <= ${old})`,
    );
  let cleared = 0;
  for (const { id } of due)
    await db.transaction(async (tx) => {
      await holdTree(tx);
      const [table] = await tx.select().from(docTables).where(eq(docTables.docId, id)).for("update");
      if (!table) return;
      const every = table.removed as RemovedColumn[];
      const gone = every.filter((r) => r.on <= old);
      const ids = gone.map((r) => r.column.id);
      if (ids.length === 0) return;
      const keys = JSON.stringify(ids);
      await tx.execute(sql`
        update docs set values = values - (select array_agg(k) from jsonb_array_elements_text(${keys}::jsonb) k)
        where table_id = ${id} and exists
          (select 1 from jsonb_array_elements_text(${keys}::jsonb) k where jsonb_exists(values, k))`);
      const links = gone.flatMap((r) => (r.column.link ? [r.column.link] : []));
      if (links.length > 0) await tx.delete(docRowLinks).where(and(inArray(docRowLinks.link, links)));
      await tx
        .update(docTables)
        .set({ removed: every.filter((r) => !gone.includes(r)) })
        .where(eq(docTables.docId, id));
      cleared += ids.length;
    });
  return cleared;
}
