import { and, eq, gte, inArray, lt, max, sql, type SQL } from "drizzle-orm";
import type { Db } from "../../db/client";
import { docs } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { readableDocs } from "../access";
import {
  cleanTitle,
  derived,
  holdTree,
  isDocId,
  readableDoc,
  renameDoc,
  type DocRow,
  type SaveOptions,
  type Tx,
} from "../docs";
import { DOC_MESSAGES, docLocked, docNotFound, fail, type DocFailure } from "../messages";
import { docNames, type DocNames } from "../names";
import { emptyDoc, isUuid } from "../schema";
import { held } from "../steps";
import { ADDED, keepVersion } from "../versions";
import {
  heldValue,
  postOf,
  readValue,
  TABLE_LIMITS,
  VALUE_MESSAGES,
  type CellValue,
  type Column,
  type RowValues,
} from "./columns";
import { linksOf, type RowLinks } from "./links";
import { filtersSql, groupSql, sortSql, sumSql, type Looker } from "./query";
import { readTable, tableGone, tableLocked, type TableRecord } from "./tables";
import { rowFor, type Filter, type Sort, type View } from "./views";

export type TableRow = {
  id: string;
  title: string;
  values: RowValues;
  /** Rows of other tables, by column. */
  links: RowLinks;
  /** There is something to read in it. */
  hasText: boolean;
  locked: boolean;
  updatedAt: string;
};
/** Names for the numbers in the rows, as this member may read them. */
export type CellNames = Pick<DocNames, "people" | "blog" | "social">;

export type RowsPage = {
  rows: TableRow[];
  names: CellNames;
  /** Every row the filters let through, not only those sent. */
  total: number;
  /** Of each column with numbers, over all of them. */
  sums: Record<string, number>;
};
export type BoardGroup = {
  /** A choice, a member, or null for no value. */ key: string | null;
  total: number;
};
export type BoardPage = {
  rows: (TableRow & { group: string | null })[];
  names: CellNames;
  groups: BoardGroup[];
};
export type CalendarPage = {
  rows: TableRow[];
  names: CellNames;
  /** Rows of this month that are not sent, because there are too many. */
  more: number;
  /** Rows without a day, the first of them and how many there are. */
  undated: TableRow[];
  undatedTotal: number;
};

const FIELDS = {
  id: docs.id,
  title: docs.title,
  values: docs.values,
  hasText: sql<boolean>`(${docs.plain} <> '' or cardinality(${docs.mediaIds}) > 0 or cardinality(${docs.tableIds}) > 0)`,
  lockedAt: docs.lockedAt,
  updatedAt: docs.updatedAt,
};
type Found = {
  id: string;
  title: string;
  values: Record<string, unknown>;
  hasText: boolean;
  lockedAt: Date | null;
  updatedAt: Date;
};

const rowsOf = (session: GuardSession, table: TableRecord, ...more: (SQL | undefined)[]): SQL =>
  and(eq(docs.tableId, table.doc.id), readableDocs(session), ...more)!;

async function shown(
  db: Db,
  session: GuardSession,
  table: TableRecord,
  found: Found[],
): Promise<{ rows: TableRow[]; names: CellNames }> {
  const links = await linksOf(
    db,
    session,
    table.columns,
    found.map((r) => r.id),
  );
  const rows = found.map(({ lockedAt, updatedAt, values, ...row }) => ({
    ...row,
    values: valuesOf(table.columns, values),
    links: links.get(row.id) ?? {},
    locked: lockedAt !== null,
    updatedAt: updatedAt.toISOString(),
  }));
  return { rows, names: await namesIn(db, session, table.columns, rows) };
}

/** What a row has in the columns that are there now. */
export function valuesOf(columns: readonly Column[], stored: Record<string, unknown>): RowValues {
  const values: RowValues = {};
  for (const column of columns) {
    const value = heldValue(column, stored[column.id]);
    if (value !== null) values[column.id] = value;
  }
  return values;
}

async function namesIn(
  db: Db,
  session: GuardSession,
  columns: readonly Column[],
  rows: readonly { values: RowValues }[],
): Promise<CellNames> {
  const every = (kind: Column["kind"]) =>
    columns
      .filter((c) => c.kind === kind)
      .flatMap((c) => rows.map((r) => r.values[c.id]).filter((v) => typeof v === "string"));
  const posts = every("post").map(postOf);
  const of = (kind: string) => [...new Set(posts.filter((p) => p.kind === kind).map((p) => p.id))];
  const { people, blog, social } = await docNames(db, session, {
    people: [...new Set(every("person"))],
    docs: [],
    blog: of("blog"),
    social: of("social"),
    media: [],
    tables: [],
    ideas: [],
  });
  return { people, blog, social };
}

export type RowsAsked = {
  /** The filters and the order of this view. The first one when it is not there. */
  view?: string | null;
  /** Instead of those of the view. */
  filters?: Filter[];
  sort?: Sort | null;
  /** Words in the name. */
  search?: string;
  offset?: number;
  limit?: number;
  /** The day it is for the team, for a filter by today. */
  today: string;
};

function asked(session: GuardSession, table: TableRecord, input: RowsAsked) {
  const view = table.views.find((v) => v.id === input.view) ?? table.views[0]!;
  const looker: Looker = { me: session.member.id, today: input.today };
  const words = input.search?.trim().slice(0, 100);
  return {
    view,
    filters: and(
      filtersSql(table.columns, input.filters ?? view.filters, looker),
      words ? sql`${docs.title} ilike ${`%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}` : undefined,
    ),
    order: sortSql(table.columns, input.sort === undefined ? view.sort : input.sort),
  };
}

/** Rows of a table in the order of a view, a page at a time. Null when there is no such table for the member. */
export async function listRows(
  db: Db,
  session: GuardSession,
  tableId: string,
  input: RowsAsked,
): Promise<RowsPage | null> {
  const table = await readTable(db, session, tableId);
  if (!table) return null;
  const { filters, order } = asked(session, table, input);
  const where = rowsOf(session, table, filters);
  const limit = Math.min(Math.max(input.limit ?? TABLE_LIMITS.page, 1), TABLE_LIMITS.page);
  const numbers = table.columns.filter((c) => c.kind === "number");
  const [found, [counted]] = await Promise.all([
    db
      .select(FIELDS)
      .from(docs)
      .where(where)
      .orderBy(...order)
      .limit(limit)
      .offset(Math.max(input.offset ?? 0, 0)),
    db
      .select({
        total: sql<number>`count(*)::int`,
        ...Object.fromEntries(numbers.map((c) => [`sum_${c.id}`, sumSql(c)])),
      })
      .from(docs)
      .where(where),
  ]);
  const sums = counted as unknown as Record<string, string | null>;
  return {
    ...(await shown(db, session, table, found)),
    total: counted!.total,
    sums: Object.fromEntries(numbers.map((c) => [c.id, Number(sums[`sum_${c.id}`] ?? 0)])),
  };
}

/**
 * The rows of a board: the first ones of each of its columns, or a page more of one of them. Rows without a value
 * have the key null. Null when the view has no column to make groups of.
 */
export async function boardRows(
  db: Db,
  session: GuardSession,
  tableId: string,
  input: RowsAsked & { group?: string | null },
): Promise<BoardPage | null> {
  const table = await readTable(db, session, tableId);
  if (!table) return null;
  const { view, filters, order } = asked(session, table, input);
  const column = table.columns.find((c) => c.id === view.group);
  if (!column) return null;
  const key = groupSql(column);
  const one =
    input.group === undefined
      ? undefined
      : input.group === null
        ? sql`${key} is null`
        : sql`${key} = ${input.group}`;
  const start = Math.max(input.offset ?? 0, 0);
  const ranked = db
    .select({
      ...FIELDS,
      group: sql<string | null>`${key}`.as("grouped"),
      hasText: FIELDS.hasText.as("has_text"),
      n: sql<number>`row_number() over (partition by ${key} order by ${sql.join(order, sql`, `)})`.as("n"),
    })
    .from(docs)
    .where(rowsOf(session, table, filters, one))
    .as("ranked");
  const [found, groups] = await Promise.all([
    db
      .select()
      .from(ranked)
      .where(and(sql`${ranked.n} > ${start}`, sql`${ranked.n} <= ${start + TABLE_LIMITS.boardPage}`))
      .orderBy(ranked.n),
    db
      .select({ key: sql<string | null>`${key}`, total: sql<number>`count(*)::int` })
      .from(docs)
      .where(rowsOf(session, table, filters, one))
      .groupBy(sql`1`),
  ]);
  const { rows, names } = await shown(
    db,
    session,
    table,
    found.map(({ group: _, n: __, ...row }) => row),
  );
  return { rows: rows.map((row, i) => ({ ...row, group: found[i]!.group })), names, groups };
}

/** Rows whose day is between two days, the last one left out, and those without a day. */
export async function calendarRows(
  db: Db,
  session: GuardSession,
  tableId: string,
  input: RowsAsked & { from: string; to: string },
): Promise<CalendarPage | null> {
  const table = await readTable(db, session, tableId);
  if (!table) return null;
  const { view, filters, order } = asked(session, table, input);
  const column = table.columns.find((c) => c.id === view.date);
  if (!column) return null;
  const day = sql`${groupSql(column)} collate "C"`;
  const between = rowsOf(session, table, filters, gte(day, input.from), lt(day, input.to));
  const without = rowsOf(session, table, filters, sql`${groupSql(column)} is null`);
  const count = async (where: SQL) =>
    (
      await db
        .select({ n: sql<number>`count(*)::int` })
        .from(docs)
        .where(where)
    )[0]!.n;
  const [found, total, undated, undatedTotal] = await Promise.all([
    db
      .select(FIELDS)
      .from(docs)
      .where(between)
      .orderBy(day, ...order)
      .limit(TABLE_LIMITS.month),
    count(between),
    db
      .select(FIELDS)
      .from(docs)
      .where(without)
      .orderBy(...order)
      .limit(TABLE_LIMITS.boardPage),
    count(without),
  ]);
  const { rows, names } = await shown(db, session, table, [...found, ...undated]);
  return {
    rows: rows.slice(0, found.length),
    names,
    more: total - found.length,
    undated: rows.slice(found.length),
    undatedTotal,
  };
}

/** One row with its names, as the pages of a table send it. */
export async function rowById(
  db: Db,
  session: GuardSession,
  id: string,
): Promise<{ table: TableRecord; row: TableRow; names: CellNames } | null> {
  const doc = await readableDoc(db, session, id);
  const found = doc?.tableId ? await rowsById(db, session, doc.tableId, [id]) : null;
  const row = found?.rows[0];
  return row ? { table: found.table, row, names: found.names } : null;
}

/** These rows of one table, in the order they were asked for. One that is not there is left out. */
export async function rowsById(
  db: Db,
  session: GuardSession,
  tableId: string,
  ids: readonly string[],
): Promise<{ table: TableRecord; rows: TableRow[]; names: CellNames } | null> {
  const table = await readTable(db, session, tableId);
  if (!table) return null;
  const found = await db
    .select(FIELDS)
    .from(docs)
    .where(rowsOf(session, table, inArray(docs.id, [...ids])));
  const { rows, names } = await shown(db, session, table, found);
  return { table, rows: ids.flatMap((id) => rows.find((r) => r.id === id) ?? []), names };
}

export type ValuesThen = { columns: Column[]; values: RowValues; names: CellNames };

/** What an older version of a row had, in the columns its table has now. Those that link rows are not in a version. */
export async function valuesThen(
  db: Db,
  session: GuardSession,
  version: { tableId: string | null; values: Record<string, unknown> | null },
): Promise<ValuesThen | null> {
  const table = version.tableId && version.values ? await readTable(db, session, version.tableId) : null;
  if (!table) return null;
  const columns = table.columns.filter((c) => c.kind !== "rows");
  const values = valuesOf(columns, version.values!);
  return { columns, values, names: await namesIn(db, session, columns, [{ values }]) };
}

/** Changes whenever a row, its place in the table or the table itself changes. An open page asks for it often. */
export async function tableStamp(db: Db, session: GuardSession, id: string): Promise<string | null> {
  const table = await readTable(db, session, id);
  if (!table) return null;
  const [rows] = await db
    .select({
      n: sql<number>`count(*)::int`,
      last: sql<string>`coalesce(extract(epoch from max(${docs.updatedAt})) * 1000, 0)::bigint::text`,
    })
    .from(docs)
    .where(rowsOf(session, table));
  return [table.revision, table.doc.lockedAt ? 1 : 0, table.doc.title, rows!.n, rows!.last].join("|");
}

export type NewRowInput = {
  title?: string;
  /** By the number of the column. Words are read as the column reads them. */
  values?: Record<string, unknown>;
};
export type BadValue = { column: string; name: string; message: string };
export type ValueFailure = DocFailure & { values?: BadValue[] };

/** The values a row gets, or what is wrong with them. Null empties a cell. */
export function readValues(
  columns: readonly Column[],
  given: Record<string, unknown>,
): { ok: true; values: Record<string, CellValue | null> } | ValueFailure {
  const values: Record<string, CellValue | null> = {};
  const wrong: BadValue[] = [];
  for (const [id, one] of Object.entries(given)) {
    const column = columns.find((c) => c.id === id);
    if (!column) return fail(409, "column_gone", "That column does not exist any more. Reload the page.");
    const read = readValue(column, one);
    if (read.ok) values[id] = read.value;
    else wrong.push({ column: id, name: column.name, message: read.message });
  }
  return wrong.length > 0
    ? { ...fail(422, "value", `${wrong[0]!.name}: ${wrong[0]!.message}`), values: wrong }
    : { ok: true, values };
}

/** People and posts have to be there, and the member has to be allowed to see the post. */
async function strangers(
  db: Db,
  session: GuardSession,
  columns: readonly Column[],
  rows: { values: Record<string, CellValue | null> }[],
): Promise<ValueFailure | null> {
  const named = rows.map((r) => ({
    values: Object.fromEntries(Object.entries(r.values).filter(([, v]) => v !== null)) as RowValues,
  }));
  const names = await namesIn(db, session, columns, named);
  for (const { values } of named)
    for (const column of columns) {
      const value = values[column.id];
      if (typeof value !== "string") continue;
      const known =
        column.kind === "person"
          ? names.people[value]
          : column.kind === "post"
            ? names[postOf(value).kind][postOf(value).id]
            : null;
      if (known && known.state !== "ok") {
        const message = VALUE_MESSAGES[column.kind as "person" | "post"];
        return {
          ...fail(422, "value", `${column.name}: ${message}`),
          values: [{ column: column.id, name: column.name, message }],
        };
      }
    }
  return null;
}

export type RowsAdded = { ok: true; ids: string[] };

/**
 * Adds rows at the end. With a view, a row gets what its filters ask for, so it does not disappear at once; what is
 * sent for it counts more.
 */
export async function addRows(
  db: Db,
  session: GuardSession,
  tableId: string,
  rows: readonly NewRowInput[],
  input: { view?: string | null; today: string },
  options: SaveOptions = {},
): Promise<RowsAdded | ValueFailure> {
  const table = await readTable(db, session, tableId);
  if (!table) return tableGone();
  const view: View | undefined = table.views.find((v) => v.id === input.view);
  const start = rowFor(view?.filters ?? [], table.columns, session.member.id, input.today);
  const ready: { title: string; values: Record<string, CellValue | null> }[] = [];
  for (const row of rows) {
    const read = readValues(table.columns, row.values ?? {});
    if (!read.ok) return read;
    ready.push({
      title: cleanTitle(row.title ?? start.title),
      values: { ...start.values, ...read.values },
    });
  }
  const unknown = await strangers(db, session, table.columns, ready);
  if (unknown) return unknown;
  return db.transaction(async (tx) => {
    // Whoever makes the table private at this moment has to find the new rows too.
    await holdTree(tx);
    const now = options.now ?? new Date();
    const current = await readTable(tx, session, tableId, "update");
    if (!current) return tableGone();
    if (current.doc.lockedAt) return tableLocked();
    const [there] = await tx
      .select({ n: sql<number>`count(*)::int`, last: max(docs.position) })
      .from(docs)
      .where(rowsOf(session, current));
    if (there!.n + ready.length > TABLE_LIMITS.rows) return fail(409, "table_full", DOC_MESSAGES.tableFull);
    const body = emptyDoc();
    const made: string[] = [];
    // One statement can carry 65,000 values.
    for (let i = 0; i < ready.length; i += 1000) {
      const part = await tx
        .insert(docs)
        .values(
          ready.slice(i, i + 1000).map((row, n) => ({
            title: row.title,
            tableId,
            parentId: tableId,
            privateTo: current.doc.privateTo,
            position: (there!.last ?? -1) + 1 + i + n,
            values: stored(row.values),
            body,
            ...derived(body),
            keptVersion: ADDED,
            createdBy: session.member.id,
            updatedBy: session.member.id,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .returning({ id: docs.id });
      made.push(...part.map((r) => r.id));
    }
    return { ok: true as const, ids: made };
  });
}

const stored = (values: Record<string, CellValue | null>): Record<string, CellValue> =>
  Object.fromEntries(Object.entries(values).filter((e): e is [string, CellValue] => e[1] !== null));

/** Whether the filters of a view let a row through that was just added. */
export async function inView(
  db: Db,
  session: GuardSession,
  tableId: string,
  rowIds: readonly string[],
  input: { view?: string | null; today: string },
): Promise<string[]> {
  const table = await readTable(db, session, tableId);
  if (!table || rowIds.length === 0) return [];
  const { filters } = asked(session, table, input);
  const rows = await db
    .select({ id: docs.id })
    .from(docs)
    .where(rowsOf(session, table, inArray(docs.id, [...rowIds]), filters));
  return rows.map((r) => r.id);
}

/**
 * Changes the name or some values of a row and leaves the others as they are, so two members can fill in one row
 * together. What somebody else wrote stays in a version before it is written over.
 */
export async function changeRow(
  db: Db,
  session: GuardSession,
  id: string,
  change: NewRowInput,
  options: SaveOptions = {},
): Promise<{ ok: true } | ValueFailure> {
  const doc = await readableDoc(db, session, id);
  if (!doc?.tableId) return docNotFound();
  const tableId = doc.tableId;
  const before = await readTable(db, session, tableId);
  if (!before) return docNotFound();
  const early = readValues(before.columns, change.values ?? {});
  if (!early.ok) return early;
  const unknown = await strangers(db, session, before.columns, [early]);
  if (unknown) return unknown;
  return db.transaction(async (tx) => {
    // The table first and then the row, as changing a column does.
    const table = await readTable(tx, session, tableId, "share");
    if (!table) return docNotFound();
    if (table.doc.lockedAt) return tableLocked();
    const read = readValues(table.columns, change.values ?? {});
    if (!read.ok) return read;
    const row = await held(tx, session, id);
    if (!row) return docNotFound();
    if (row.lockedAt) return docLocked();
    const values: Record<string, unknown> = { ...row.values };
    for (const [column, value] of Object.entries(read.values))
      if (value === null) delete values[column];
      else values[column] = value;
    const title = change.title === undefined ? row.title : cleanTitle(change.title);
    if (title === row.title && JSON.stringify(values) === JSON.stringify(row.values))
      return { ok: true as const };
    const now = options.now ?? new Date();
    await keepOthers(tx, session, row, now);
    await tx
      .update(docs)
      .set({ title, values, updatedBy: session.member.id, updatedAt: now, keptVersion: -1 })
      .where(eq(docs.id, id));
    return { ok: true as const };
  });
}

/** Keeps a version of what somebody else wrote last, before it is changed. */
export async function keepOthers(tx: Tx, session: GuardSession, row: DocRow, now: Date): Promise<void> {
  if (row.updatedBy !== session.member.id) await keepVersion(tx, row, now);
}

/** Gives a doc another title. That of a row is the name in its table. */
export async function renameDocOrRow(
  db: Db,
  session: GuardSession,
  id: string,
  title: string,
  options: SaveOptions = {},
): Promise<{ ok: true; title: string } | DocFailure> {
  const doc = await readableDoc(db, session, id);
  if (!doc?.tableId) return renameDoc(db, session, id, title, options);
  const done = await changeRow(db, session, id, { title }, options);
  return done.ok ? { ok: true, title: cleanTitle(title) } : done;
}

/** Only numbers of rows, each once. Null when something else is among them. */
export const rowIds = (given: unknown): string[] | null =>
  Array.isArray(given) && given.every((id) => isUuid(id) && isDocId(id))
    ? [...new Set(given as string[])]
    : null;
