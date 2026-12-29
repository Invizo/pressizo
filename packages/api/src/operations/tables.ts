import { todayIn } from "@studio/core/blog/time";
import type { Db } from "@studio/core/db/client";
import { readableDoc } from "@studio/core/docs/docs";
import { DOC_MESSAGES, type DocFailure } from "@studio/core/docs/messages";
import { docPeople } from "@studio/core/docs/people";
import { changeTable, type TableChange, type TableChanged } from "@studio/core/docs/table/change";
import { CHOICE_TONES, COLUMN_KINDS, TABLE_LIMITS, type Column } from "@studio/core/docs/table/columns";
import { linkRows } from "@studio/core/docs/table/links";
import { addRows, changeRow, listRows, type ValueFailure } from "@studio/core/docs/table/rows";
import { createTable, readTable, type NewTable, type TableRecord } from "@studio/core/docs/table/tables";
import { COMPARISONS, VIEW_KINDS, type Sort } from "@studio/core/docs/table/views";
import { z } from "zod";
import {
  idField,
  MAX_PAGE,
  operation,
  OperationError,
  pageInput,
  pageOutput,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";
import { DOC_DATA, locked, message, onlyMe, opensAt, optionsOf, parent, title } from "./docs-shared";
import { studioUrl } from "./social";
import {
  badValues,
  choicesIn,
  columnIn,
  filterOut,
  filtersIn,
  ownColumnIn,
  rowsIn,
  valuesOut,
  viewIn,
  type Reading,
} from "./table-words";

/**
 * Tables in Docs. A table is a doc and each of its rows is one too, so what can be done with a doc (its text, its
 * place, comments, deleting it) is done with the operations for docs. Everything here takes names as well as IDs.
 */

const about = { area: "tables", ...DOC_DATA } as const satisfies Partial<Operation>;
const SAFE = { destructive: false, public: false };
const REPLACES = { destructive: true, public: false };

const nameField = (what: string) => z.string().min(1).max(TABLE_LIMITS.name).describe(what);
const table = idField("the table").describe("The table's ID. It is the ID of its doc.");
const column = nameField("The column, by its name or its ID.");
const view = nameField("The view, by its name or its ID.");
const kind = z
  .enum(COLUMN_KINDS)
  .describe(
    "text, number, choice (one of a list), choices (several of a list), person (of the team), date, tick (yes or nothing), link (a website), post (a post of the Studio), rows (rows of another table).",
  );
const choice = z.strictObject({
  id: z.string().max(16).optional().describe("The ID of a choice that is there, to give it another name."),
  name: nameField("What it says."),
  tone: z
    .enum(CHOICE_TONES)
    .optional()
    .describe("Its colour: neutral is grey, info blue, ok green, warn yellow, crit red."),
});
const newColumn = {
  name: nameField("Its name."),
  kind,
  choices: z
    .array(choice.omit({ id: true }))
    .max(TABLE_LIMITS.choices)
    .optional()
    .describe(
      "For choice and choices: the list, in its order. A choice without one starts with To do, In progress and Done.",
    ),
  otherTable: z
    .uuid()
    .optional()
    .describe("For rows: the ID of the other table. It gets a column too, with the rows of this one."),
};
const values = z
  .record(
    z.string().max(TABLE_LIMITS.name),
    z.union([
      z.string().max(TABLE_LIMITS.text),
      z.number(),
      z.boolean(),
      z.array(z.string().max(TABLE_LIMITS.name)).max(TABLE_LIMITS.choices),
      z.object({ post: z.string().max(60) }),
      z.null(),
    ]),
  )
  .describe(
    "Values by the name of their column, as list_table_rows gives them: words, a number, the name of a choice, a list of names for choices, a person's name or me, a date as 2027-01-31, true for a tick, the address of a website, blog:ID or social:ID for a post. null empties a cell. Rows of another table are linked with link_table_rows.",
  );
const rowTitle = z.string().max(200).describe("The name of the row.");
const filters = z
  .array(
    z.strictObject({
      column: nameField("The column, by its name or its ID. Name is the one with the names of the rows."),
      how: z
        .enum(COMPARISONS)
        .describe(
          "Text and websites take contains, contains_not and is; numbers is, over and under; choices and people any_of and none_of; dates is, before and after; a tick on and off. All others also take empty and filled.",
        ),
      value: z
        .union([
          z.string().max(TABLE_LIMITS.text),
          z.number(),
          z.array(z.string().max(TABLE_LIMITS.name)).max(TABLE_LIMITS.choices),
        ])
        .optional()
        .describe(
          "A list of names for any_of and none_of, with me for the member who looks. today works for a date. Nothing for on, off, empty and filled.",
        ),
    }),
  )
  .max(TABLE_LIMITS.filters);
const orderBy = nameField("The column that gives the order, by its name or its ID.");
const descending = z.boolean().describe("true: the last, the latest or the largest first.");
const hidden = z
  .array(z.string().max(TABLE_LIMITS.name))
  .max(TABLE_LIMITS.columns)
  .describe("The columns this view does not show, by their names.");
const loseValues = z
  .boolean()
  .optional()
  .describe(
    "true when values are lost that do not fit. Without it such a change is refused and says how many.",
  );

const changed = z.object({ id: z.uuid().describe("The table's ID."), studioUrl: opensAt, message });
const madeColumn = changed.extend({ columnId: z.string().describe("The column's ID.") });
const madeView = changed.extend({ viewId: z.string().describe("The view's ID.") });
const lost = {
  lost: z.number().describe("How many rows lost a value."),
};

const said = (ctx: OperationContext, id: string, words: string) => ({
  id,
  studioUrl: studioUrl(ctx, `/docs/${id}`),
  message: words,
});

async function tableOf(ctx: OperationContext, id: string, db: Db = ctx.studio.db): Promise<TableRecord> {
  const found = await readTable(db, ctx.session, id);
  if (!found) throw new OperationError(404, "not_found", DOC_MESSAGES.tableGone);
  return found;
}
const readingOf = async (
  ctx: OperationContext,
  { columns }: Pick<TableRecord, "columns">,
): Promise<Reading> => ({
  columns,
  people: await docPeople(ctx.studio.db),
  me: ctx.actor.memberId,
});
const todayOf = (ctx: OperationContext) => todayIn(ctx.studio.timeZone, ctx.studio.now());

/** Several steps that happen together or not at all: a refusal in one takes back those before it. */
const together = <T>(ctx: OperationContext, steps: (db: Db) => Promise<T>): Promise<T> =>
  ctx.studio.db.transaction((tx) => steps(tx as unknown as Db));

const change = async (ctx: OperationContext, id: string, one: TableChange, db: Db = ctx.studio.db) =>
  unwrap<TableChanged | DocFailure>(await changeTable(db, ctx.session, id, one, optionsOf(ctx)));

/** A refusal of values, with the names of the columns and what they take. */
function kept<R extends { ok: true }>(done: R | ValueFailure, columns: readonly Column[]): R {
  if (!done.ok && "values" in done && done.values) throw badValues(columns, done.values, "rows");
  return unwrap(done as R | DocFailure) as R;
}

/** What a change of a column would take away. Nothing is stored. */
export async function lossOf(
  db: Db,
  session: OperationContext["session"],
  id: string,
  one: TableChange,
): Promise<{ held: number; lost: number; views: string[] }> {
  const {
    held = 0,
    lost = 0,
    views = [],
  } = unwrap<TableChanged | DocFailure>(await changeTable(db, session, id, one, { trial: true }));
  return { held, lost, views };
}
export const lostWords = (lost: number, held: number) =>
  `${lost.toLocaleString("en-GB")} of ${held.toLocaleString("en-GB")} ${held === 1 ? "value" : "values"}`;

/** Refuses a change that takes values away, until the caller says that this is meant. */
export async function agreedLoss(
  db: Db,
  session: OperationContext["session"],
  id: string,
  one: TableChange,
  agreed: boolean | undefined,
) {
  const loss = await lossOf(db, session, id, one);
  if (loss.lost > 0 && !agreed)
    throw new OperationError(
      409,
      "values_lost",
      `${lostWords(loss.lost, loss.held)} in this column would be lost.`,
      { problems: [{ field: "loseValues", message: "Send true when that is meant." }] },
    );
  return loss;
}

type NewColumn = z.output<z.ZodObject<typeof newColumn>>;
async function addColumn(ctx: OperationContext, id: string, input: NewColumn, before: string | null, db: Db) {
  const { name, kind, choices, otherTable } = input;
  if (choices && kind !== "choice" && kind !== "choices")
    throw new OperationError(400, "invalid_input", `"${name}" cannot have choices.`, {
      problems: [{ field: "choices", message: "Only the kinds choice and choices have a list." }],
    });
  const done = await change(
    ctx,
    id,
    {
      do: "add_column",
      kind,
      name,
      ...(choices ? { choices: choicesIn([], choices) } : {}),
      ...(otherTable ? { table: otherTable } : {}),
      before,
    },
    db,
  );
  return done.made!;
}

type RowInput = { title?: string | undefined; values?: Record<string, unknown> | undefined };
async function writeRows(ctx: OperationContext, id: string, rows: readonly RowInput[], db: Db) {
  const { columns } = await tableOf(ctx, id, db);
  const ready = rowsIn(await readingOf(ctx, { columns }), rows);
  const place = { today: todayOf(ctx) };
  return kept(await addRows(db, ctx.session, id, ready, place, optionsOf(ctx)), columns).ids;
}

const newTable = {
  title: title.min(1).describe("Its name, at most 200 characters."),
  columns: z
    .array(z.strictObject(newColumn))
    .max(TABLE_LIMITS.columns)
    .optional()
    .describe("Its columns beside the name of a row, from the left."),
  rows: z
    .array(z.strictObject({ title: rowTitle, values: values.optional() }))
    .max(MAX_PAGE)
    .optional()
    .describe("Its first rows, at most 100. add_table_rows adds more."),
};
const madeTable = changed.extend({
  rowIds: z.array(z.uuid()).describe("The IDs of its rows, in their order."),
});

async function makeTable(
  ctx: OperationContext,
  input: z.output<z.ZodObject<typeof newTable>>,
  place: Pick<NewTable, "parentId" | "privateToMe">,
  words: string,
) {
  const { id, rowIds } = await together(ctx, async (db) => {
    const made = unwrap(await createTable(db, ctx.session, { title: input.title, ...place }, optionsOf(ctx)));
    for (const one of input.columns ?? []) await addColumn(ctx, made.id, one, null, db);
    return { id: made.id, rowIds: input.rows?.length ? await writeRows(ctx, made.id, input.rows, db) : [] };
  });
  return { ...said(ctx, id, words), rowIds };
}

const cursorOf = (offset: number) => Buffer.from(`row ${offset}`, "utf8").toString("base64url");
function offsetIn(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const offset = Number(/^row (\d{1,6})$/.exec(Buffer.from(cursor, "base64url").toString("utf8"))?.[1]);
  if (Number.isInteger(offset)) return offset;
  throw new OperationError(400, "invalid_input", "The cursor is not one of ours.", {
    problems: [{ field: "cursor", message: "Use nextCursor from the last answer." }],
  });
}

/** Undefined: as it was. */
function sortIn(
  columns: readonly Column[],
  given: { orderBy?: string | null | undefined; descending?: boolean | undefined },
  now: Sort | null = null,
): Sort | null | undefined {
  if (given.orderBy === null) return null;
  if (given.orderBy !== undefined)
    return { column: columnIn(columns, given.orderBy, "orderBy").id, down: given.descending ?? false };
  if (given.descending === undefined) return undefined;
  if (now) return { ...now, down: given.descending };
  throw new OperationError(400, "invalid_input", "There is no order to turn around.", {
    problems: [{ field: "orderBy", message: "Send the column that gives the order." }],
  });
}

const viewOutput = z.object({
  id: z.string().describe("The view's ID."),
  name: z.string().describe("Its name."),
  kind: z.enum(VIEW_KINDS).describe("What it looks like."),
  madeOf: z
    .string()
    .nullable()
    .describe("The column a board is grouped by, or the one with the days of a calendar."),
  hidden: z.array(z.string()).describe("The columns it leaves out."),
  filters: z
    .array(z.object({ column: z.string(), how: z.string(), value: z.unknown().optional() }))
    .describe("Only rows that fit all of them are shown."),
  orderBy: z.string().nullable().describe("The column that gives the order. null: as the rows were added."),
  descending: z.boolean().describe("true: the last first."),
});

export const tablesOperations: readonly Operation[] = [
  operation({
    ...about,
    name: "get_table",
    title: "Read a table",
    description:
      "The columns and views of a table, without its rows. list_docs with tables finds tables, get_doc reads the text below one.",
    scope: "read",
    http: { method: "GET", path: "/tables/{id}" },
    marks: SAFE,
    input: z.strictObject({ id: table }),
    output: z.object({
      id: z.uuid().describe("The table's ID."),
      title: z.string().describe("Its name."),
      columns: z
        .array(
          z.object({
            id: z.string().describe("The column's ID. It stays when the name changes."),
            name: z.string().describe("Its name."),
            kind,
            choices: z
              .array(z.object({ id: z.string(), name: z.string(), tone: z.enum(CHOICE_TONES) }))
              .optional()
              .describe("The list to choose from, in its order."),
            otherTable: z
              .object({ id: z.uuid(), title: z.string().nullable() })
              .optional()
              .describe("The table the rows in it come from."),
          }),
        )
        .describe("Its columns beside the name of a row, from the left."),
      views: z.array(viewOutput).describe("How it can be looked at. They are the same for everybody."),
      rows: z.number().describe("How many rows it has."),
      inCalendar: z
        .string()
        .nullable()
        .describe("The column whose days stand in the Calendar of the Studio. null: none."),
      deletedColumns: z
        .array(z.object({ id: z.string(), name: z.string(), kind, deletedAt: time }))
        .describe(
          "Columns that restore_table_column brings back, for a day after they were deleted or changed.",
        ),
      locked,
      onlyMe,
      studioUrl: opensAt,
    }),
    async run(ctx, { id }) {
      const { db } = ctx.studio;
      const found = await tableOf(ctx, id);
      const { columns, views, removed, calendarColumn, doc } = found;
      const reading = await readingOf(ctx, found);
      const nameOf = (column: string | null) => (column ? columnIn(columns, column).name : null);
      const others = await Promise.all(
        columns.map(async ({ table: other }) =>
          other
            ? { id: other, title: (await readableDoc(db, ctx.session, other))?.title ?? null }
            : undefined,
        ),
      );
      const all = { filters: [], sort: null, limit: 1, today: todayOf(ctx) };
      return {
        id,
        title: doc.title,
        columns: columns.map((c, n) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          ...(c.choices ? { choices: c.choices } : {}),
          ...(others[n] ? { otherTable: others[n] } : {}),
        })),
        views: views.map((v) => ({
          id: v.id,
          name: v.name,
          kind: v.kind,
          madeOf: nameOf(v.group ?? v.date),
          hidden: v.hidden.map((c) => nameOf(c)!),
          filters: v.filters.map((f) => filterOut(reading, f)),
          orderBy: nameOf(v.sort?.column ?? null),
          descending: v.sort?.down ?? false,
        })),
        rows: (await listRows(db, ctx.session, id, all))!.total,
        inCalendar: nameOf(calendarColumn),
        deletedColumns: removed.map(({ column: { id, name, kind }, on }) => ({
          id,
          name,
          kind,
          deletedAt: on,
        })),
        locked: doc.lockedAt !== null,
        onlyMe: doc.privateTo !== null,
        studioUrl: studioUrl(ctx, `/docs/${id}`),
      };
    },
  }),

  operation({
    ...about,
    name: "list_table_rows",
    title: "List the rows of a table",
    description:
      "The rows of a table with their values. With view they are those of that view in its order, otherwise all of them as they were added. Your own filters and order take the place of the view's. A row is a doc: get_doc with its ID has the text on its page.",
    scope: "read",
    http: { method: "GET", path: "/tables/{id}/rows" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      view: view.optional(),
      search: z.string().max(100).optional().describe("Only rows with these words in their name."),
      filters: filters
        .optional()
        .describe("Only rows that fit all of them. In a query each is a JSON object."),
      orderBy: orderBy.optional(),
      descending: descending.optional(),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The row's ID. It is the ID of its doc."),
            title: z.string().describe("Its name. Empty when it has none yet."),
            values: z
              .record(z.string(), z.unknown())
              .describe(
                "By the name of the column. Empty cells are left out. Rows of another table have their IDs.",
              ),
            hasText: z.boolean().describe("true: there is a text on its page."),
            locked,
            updatedAt: time,
          }),
        )
        .describe("The rows of this page."),
      total: z.number().describe("How many rows fit, on all pages."),
      sums: z
        .record(z.string(), z.number())
        .describe("The sum of each column with numbers, over all rows that fit."),
      ...pageOutput,
    }),
    async run(ctx, { id, view: wanted, search, filters: given, limit, cursor, ...order }) {
      const found = await tableOf(ctx, id);
      const reading = await readingOf(ctx, found);
      const from = wanted === undefined ? null : viewIn(found.views, wanted);
      const offset = offsetIn(cursor);
      const page = await listRows(ctx.studio.db, ctx.session, id, {
        view: from?.id ?? null,
        filters: given ? filtersIn(reading, given) : (from?.filters ?? []),
        sort: sortIn(found.columns, order, from?.sort) ?? from?.sort ?? null,
        ...(search ? { search } : {}),
        offset,
        limit,
        today: todayOf(ctx),
      });
      if (!page) throw new OperationError(404, "not_found", DOC_MESSAGES.tableGone);
      const { rows, names, total, sums } = page;
      return {
        items: rows.map((row) => ({
          id: row.id,
          title: row.title,
          values: valuesOut(found.columns, row, names),
          hasText: row.hasText,
          locked: row.locked,
          updatedAt: row.updatedAt,
        })),
        total,
        sums: Object.fromEntries(
          Object.entries(sums).map(([column, sum]) => [columnIn(found.columns, column).name, sum]),
        ),
        nextCursor: offset + rows.length < total && rows.length > 0 ? cursorOf(offset + rows.length) : null,
      };
    },
  }),

  operation({
    ...about,
    name: "create_table",
    title: "Make a table",
    description:
      "Makes a table with its columns and first rows, at the top of Docs or inside a doc. To show it in the text of a doc, put a link to it alone in a paragraph there, as create_doc describes.",
    scope: "write",
    http: { method: "POST", path: "/tables" },
    marks: SAFE,
    input: z.strictObject({ ...newTable, parentId: parent.optional() }),
    output: madeTable,
    run: (ctx, { parentId = null, ...input }) =>
      makeTable(ctx, input, { parentId }, "The table is in Docs, and the team can open it."),
  }),

  operation({
    ...about,
    only: "assistant",
    name: "create_private_table",
    title: "Make a table only for yourself",
    description:
      "Makes a table at the top that only this person can open. share_doc_with_team gives it to the team later.",
    scope: "write",
    http: { method: "POST", path: "/private-tables" },
    marks: SAFE,
    input: z.strictObject(newTable),
    output: madeTable,
    run: (ctx, input) =>
      makeTable(ctx, input, { privateToMe: true }, "The table is in Docs, and only you see it."),
  }),

  operation({
    ...about,
    name: "add_table_rows",
    title: "Add rows to a table",
    description: "Adds rows at the end of a table. Either all of them are added or none.",
    scope: "write",
    http: { method: "POST", path: "/tables/{id}/rows" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      rows: z
        .array(z.strictObject({ title: rowTitle, values: values.optional() }))
        .min(1)
        .max(MAX_PAGE)
        .describe("The rows, at most 100."),
    }),
    output: madeTable,
    async run(ctx, { id, rows }) {
      const rowIds = await writeRows(ctx, id, rows, ctx.studio.db);
      return { ...said(ctx, id, rows.length === 1 ? "Row added." : `${rows.length} rows added.`), rowIds };
    },
  }),

  operation({
    ...about,
    name: "change_table_rows",
    title: "Change rows of a table",
    description:
      "Changes names and values of rows. What you do not send stays as it is. Either all of them are changed or none. update_doc changes the text on the page of a row, delete_doc deletes a row.",
    scope: "write",
    http: { method: "PATCH", path: "/tables/{id}/rows" },
    marks: REPLACES,
    input: z.strictObject({
      id: table,
      rows: z
        .array(
          z.strictObject({ id: idField("the row"), title: rowTitle.optional(), values: values.optional() }),
        )
        .min(1)
        .max(MAX_PAGE)
        .describe("The rows with what changes, at most 100."),
    }),
    output: changed,
    async run(ctx, { id, rows }) {
      const { columns } = await tableOf(ctx, id);
      const ready = rowsIn(await readingOf(ctx, { columns }), rows).map((row, n) => ({
        ...row,
        id: rows[n]!.id,
        n,
      }));
      // Always in the same order, so two calls for the same rows wait for each other and do not block.
      ready.sort((a, b) => (a.id < b.id ? -1 : 1));
      await together(ctx, async (db) => {
        for (const { n, id: rowId, ...row } of ready) {
          if ((await readableDoc(db, ctx.session, rowId))?.tableId !== id)
            throw new OperationError(404, "not_found", "A row was not found in this table.", {
              problems: [{ field: `rows.${n}.id`, message: "list_table_rows has the IDs." }],
            });
          kept(await changeRow(db, ctx.session, rowId, row, optionsOf(ctx)), columns);
        }
      });
      return said(ctx, id, rows.length === 1 ? "Row changed." : `${rows.length} rows changed.`);
    },
  }),

  operation({
    ...about,
    name: "link_table_rows",
    title: "Link rows of two tables",
    description:
      "Links a row to rows of another table, or takes the links away, in a column of the kind rows. Both tables show it.",
    scope: "write",
    http: { method: "PUT", path: "/tables/{id}/rows/{rowId}/links" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      rowId: idField("the row"),
      column,
      rows: z
        .array(z.uuid())
        .min(1)
        .max(TABLE_LIMITS.links)
        .describe("The IDs of the rows of the other table."),
      linked: z.boolean().describe("false: takes these links away."),
    }),
    output: changed,
    async run(ctx, { id, rowId, column: wanted, rows, linked }) {
      const { columns } = await tableOf(ctx, id);
      const { id: columnId, kind: is, name } = ownColumnIn(columns, wanted);
      if (is !== "rows")
        throw new OperationError(422, "value", `"${name}" has no rows of another table.`, {
          problems: [{ field: "column", message: "Choose a column of the kind rows." }],
        });
      const { db } = ctx.studio;
      if ((await readableDoc(db, ctx.session, rowId))?.tableId !== id)
        throw new OperationError(404, "not_found", "That row was not found in this table.");
      const one = { column: columnId, ...(linked ? { add: rows } : { remove: rows }) };
      unwrap(await linkRows(db, ctx.session, rowId, one, optionsOf(ctx)));
      return said(ctx, id, linked ? "Linked. Both tables show it." : "The links are taken away.");
    },
  }),

  operation({
    ...about,
    name: "add_table_column",
    title: "Add a column to a table",
    description: "Adds a column in front of another one or at the end.",
    scope: "write",
    http: { method: "POST", path: "/tables/{id}/columns" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      ...newColumn,
      before: column.optional().describe("The column it goes in front of. At the end without it."),
    }),
    output: madeColumn,
    async run(ctx, { id, before, ...input }) {
      const { columns } = await tableOf(ctx, id);
      const place = before === undefined ? null : ownColumnIn(columns, before, "before").id;
      const columnId = await addColumn(ctx, id, input, place, ctx.studio.db);
      return { ...said(ctx, id, `The table has the column "${input.name}" now.`), columnId };
    },
  }),

  operation({
    ...about,
    name: "change_table_column",
    title: "Rename or move a column",
    description:
      "Gives a column another name or another place. change_table_choices changes its list, turn_table_column its kind.",
    scope: "write",
    http: { method: "PATCH", path: "/tables/{id}/columns/{column}" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      column,
      name: nameField("Its new name.").optional(),
      before: column.nullable().optional().describe("The column it goes in front of. null: to the end."),
    }),
    output: changed,
    async run(ctx, { id, column: wanted, name, before }) {
      const { columns } = await tableOf(ctx, id);
      const { id: columnId } = ownColumnIn(columns, wanted);
      const place = before ? ownColumnIn(columns, before, "before").id : null;
      await together(ctx, async (db) => {
        if (name !== undefined) await change(ctx, id, { do: "change_column", column: columnId, name }, db);
        if (before !== undefined)
          await change(ctx, id, { do: "move_column", column: columnId, before: place }, db);
      });
      return said(ctx, id, "Column changed.");
    },
  }),

  operation({
    ...about,
    name: "change_table_choices",
    title: "Change the choices of a column",
    description:
      "Replaces the list of a column of the kind choice or choices. Send all of it in its order. A choice you leave out is taken from the rows that have it. One with the name or the ID of a choice that is there keeps its rows.",
    scope: "write",
    http: { method: "PUT", path: "/tables/{id}/columns/{column}/choices" },
    marks: REPLACES,
    input: z.strictObject({
      id: table,
      column,
      choices: z.array(choice).max(TABLE_LIMITS.choices).describe("The whole list, in its order."),
      loseValues,
    }),
    output: changed.extend(lost),
    async run(ctx, { id, loseValues: agreed, ...input }) {
      const one = choicesChange(await tableOf(ctx, id), input);
      return together(ctx, async (db) => {
        const loss = await agreedLoss(db, ctx.session, id, one, agreed);
        await change(ctx, id, one, db);
        return { ...said(ctx, id, "The column has its new choices."), lost: loss.lost };
      });
    },
  }),

  operation({
    ...about,
    name: "turn_table_column",
    title: "Change the kind of a column",
    description:
      "Changes a column to another kind and keeps every value that fits. Words become a list of choices. person, post and rows cannot be chosen for this. restore_table_column takes it back for a day.",
    scope: "write",
    http: { method: "POST", path: "/tables/{id}/columns/{column}/kind" },
    marks: REPLACES,
    input: z.strictObject({ id: table, column, kind, loseValues }),
    output: madeColumn.extend({
      ...lost,
      restoreId: z.string().describe("Send it to restore_table_column to take this back."),
    }),
    async run(ctx, { id, column: wanted, kind: to, loseValues: agreed }) {
      const { id: columnId, name } = ownColumnIn((await tableOf(ctx, id)).columns, wanted);
      const one = { do: "turn_column", column: columnId, kind: to } as const;
      return together(ctx, async (db) => {
        const loss = await agreedLoss(db, ctx.session, id, one, agreed);
        const done = await change(ctx, id, one, db);
        return {
          ...said(ctx, id, `"${name}" has another kind now. It can be taken back for a day.`),
          columnId: done.made!,
          restoreId: done.undo!,
          lost: loss.lost,
        };
      });
    },
  }),

  operation({
    ...about,
    name: "delete_table_column",
    title: "Delete a column of a table",
    description:
      "Deletes a column with its values, and takes it out of the views. A column of the kind rows goes from the other table too. restore_table_column brings it back for a day.",
    scope: "write",
    http: { method: "DELETE", path: "/tables/{id}/columns/{column}" },
    marks: REPLACES,
    input: z.strictObject({ id: table, column }),
    output: changed.extend({
      restoreId: z.string().describe("Send it to restore_table_column to bring the column back."),
      ...lost,
    }),
    async run(ctx, { id, column: wanted }) {
      const { id: columnId, name } = ownColumnIn((await tableOf(ctx, id)).columns, wanted);
      const done = await change(ctx, id, { do: "delete_column", column: columnId });
      return {
        ...said(ctx, id, `"${name}" is deleted. It can be brought back for a day.`),
        restoreId: done.undo!,
        lost: done.lost ?? 0,
      };
    },
  }),

  operation({
    ...about,
    name: "restore_table_column",
    title: "Bring back a column of a table",
    description:
      "Brings back a column that was deleted, or that was changed to another kind, with its values. It works for a day.",
    scope: "write",
    http: { method: "POST", path: "/tables/{id}/deleted-columns/{columnId}/restore" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      columnId: z
        .string()
        .min(1)
        .max(16)
        .describe("Its ID, from get_table or as the restoreId of the change."),
    }),
    output: changed,
    async run(ctx, { id, columnId }) {
      const back = await change(ctx, id, { do: "undo_column", column: columnId });
      const { name } = back.table.columns.find((c) => c.id === columnId)!;
      return said(ctx, id, `"${name}" is back with its values.`);
    },
  }),

  operation({
    ...about,
    name: "add_table_view",
    title: "Add a view to a table",
    description:
      "Adds a way to look at a table that everybody then has. A board needs a column of the kind choice or person, a calendar one of the kind date.",
    scope: "write",
    http: { method: "POST", path: "/tables/{id}/views" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      kind: z.enum(VIEW_KINDS).describe("What it looks like."),
      name: nameField("Its name. Without one it is called by its kind.").optional(),
      column: column
        .optional()
        .describe("What a board is grouped by, or the days of a calendar. Without it the first that fits."),
      filters: filters.optional().describe("Only rows that fit all of them are shown."),
      orderBy: orderBy.optional(),
      descending: descending.optional(),
      hidden: hidden.optional(),
    }),
    output: madeView,
    async run(ctx, { id, kind: is, name, column: from, ...parts }) {
      const found = await tableOf(ctx, id);
      const more = await partsIn(ctx, found, parts, null);
      const viewId = await together(ctx, async (db) => {
        const made = await change(
          ctx,
          id,
          {
            do: "add_view",
            kind: is,
            ...(name === undefined ? {} : { name }),
            ...(from === undefined ? {} : { column: ownColumnIn(found.columns, from).id }),
          },
          db,
        );
        if (Object.keys(more).length > 0)
          await change(ctx, id, { do: "change_view", view: made.made!, ...more }, db);
        return made.made!;
      });
      return {
        ...said(ctx, id, "The table has a new view."),
        studioUrl: studioUrl(ctx, `/docs/${id}?view=${viewId}`),
        viewId,
      };
    },
  }),

  operation({
    ...about,
    name: "change_table_view",
    title: "Change a view of a table",
    description:
      "Changes the name, the filters, the order, the hidden columns or the place of a view, for everybody. What you do not send stays as it is. Filters and hidden columns replace the ones before.",
    scope: "write",
    http: { method: "PATCH", path: "/tables/{id}/views/{view}" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      view,
      name: nameField("Its new name.").optional(),
      column: column.optional().describe("What a board is grouped by, or the days of a calendar."),
      filters: filters
        .optional()
        .describe("Only rows that fit all of them are shown. An empty list: all rows."),
      orderBy: orderBy
        .nullable()
        .optional()
        .describe("The column that gives the order. null: as they were added."),
      descending: descending.optional(),
      hidden: hidden.optional(),
      before: view.nullable().optional().describe("The view it goes in front of. null: to the end."),
    }),
    output: changed,
    async run(ctx, { id, view: wanted, name, column: from, before, ...parts }) {
      const found = await tableOf(ctx, id);
      const now = viewIn(found.views, wanted);
      const place = before ? viewIn(found.views, before, "before").id : null;
      const more = {
        ...(await partsIn(ctx, found, parts, now.sort)),
        ...(name === undefined ? {} : { name }),
        ...(from === undefined ? {} : { column: ownColumnIn(found.columns, from).id }),
      };
      await together(ctx, async (db) => {
        if (Object.keys(more).length > 0)
          await change(ctx, id, { do: "change_view", view: now.id, ...more }, db);
        if (before !== undefined) await change(ctx, id, { do: "move_view", view: now.id, before: place }, db);
      });
      return said(ctx, id, "View changed.");
    },
  }),

  operation({
    ...about,
    name: "delete_table_view",
    title: "Delete a view of a table",
    description: "Deletes a view for everybody. The rows and columns stay. The last view cannot be deleted.",
    scope: "write",
    http: { method: "DELETE", path: "/tables/{id}/views/{view}" },
    marks: REPLACES,
    input: z.strictObject({ id: table, view }),
    output: changed,
    async run(ctx, { id, view: wanted }) {
      const { id: viewId, name } = viewIn((await tableOf(ctx, id)).views, wanted);
      await change(ctx, id, { do: "delete_view", view: viewId });
      return said(ctx, id, `The view "${name}" is deleted.`);
    },
  }),

  operation({
    ...about,
    name: "show_table_in_calendar",
    title: "Show a table in the Calendar",
    description:
      "Puts the rows of a table on their days in the Calendar of the Studio, next to the posts, or takes them out of it. The same for everybody who can open the table.",
    scope: "write",
    http: { method: "PUT", path: "/tables/{id}/calendar" },
    marks: SAFE,
    input: z.strictObject({
      id: table,
      column: column
        .nullable()
        .describe("The column with the days, by its name or its ID. null: takes them out."),
    }),
    output: changed,
    async run(ctx, { id, column: wanted }) {
      const chosen = wanted === null ? null : ownColumnIn((await tableOf(ctx, id)).columns, wanted);
      await change(ctx, id, { do: "show_in_calendar", column: chosen?.id ?? null });
      return said(
        ctx,
        id,
        chosen
          ? `The rows stand in the Calendar on the day in "${chosen.name}".`
          : "The rows are out of the Calendar.",
      );
    },
  }),
];

/** The new list of a column as a change. A card asks with it too what would be lost. */
export function choicesChange(
  { columns }: Pick<TableRecord, "columns">,
  input: {
    column: string;
    choices: readonly { id?: string; name: string; tone?: (typeof CHOICE_TONES)[number] }[];
  },
) {
  const found = ownColumnIn(columns, input.column);
  if (!found.choices)
    throw new OperationError(422, "no_choices", `"${found.name}" has no list of choices.`, {
      problems: [{ field: "column", message: "Choose a column of the kind choice or choices." }],
    });
  return {
    do: "change_column",
    column: found.id,
    choices: choicesIn(found.choices, input.choices),
  } as const;
}

/** The filters, the order and the hidden columns of a view, as far as they were sent. */
async function partsIn(
  ctx: OperationContext,
  found: TableRecord,
  parts: {
    filters?: z.output<typeof filters> | undefined;
    orderBy?: string | null | undefined;
    descending?: boolean | undefined;
    hidden?: string[] | undefined;
  },
  now: Sort | null,
) {
  const sort = sortIn(found.columns, parts, now);
  return {
    ...(parts.filters ? { filters: filtersIn(await readingOf(ctx, found), parts.filters) } : {}),
    ...(sort === undefined ? {} : { sort }),
    ...(parts.hidden
      ? { hidden: parts.hidden.map((one, n) => ownColumnIn(found.columns, one, `hidden.${n}`).id) }
      : {}),
  };
}
