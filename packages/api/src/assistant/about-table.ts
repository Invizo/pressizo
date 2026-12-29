import type { ChangeField } from "@studio/core/assistant/types";
import type { ChoiceTone, ColumnKind } from "@studio/core/docs/table/columns";
import { rowsById } from "@studio/core/docs/table/rows";
import type { Comparison, ViewKind } from "@studio/core/docs/table/views";
import { COMPARISON_WORDS, KIND_WORDS, TONE_WORDS, VIEW_WORDS } from "@studio/core/docs/table/words";
import { valuesOut } from "../operations/table-words";
import { missing, shown, tryOut, type Data, type FindTarget, type Reader } from "./about-target";

/**
 * Cards about tables. The change is tried in a transaction that is taken back, and the card says what was different
 * then. So a change that would be refused never becomes a card, and what comes along with one, such as a filter that
 * goes with its column, stands on it too.
 */

export const TABLE_LABELS: Record<string, string> = {
  choices: "Choices",
  column: "Made of",
  columnId: "Column",
  columns: "Columns",
  descending: "The last first",
  filters: "Filters",
  hidden: "Hidden columns",
  linked: "Linked",
  loseValues: "Values may be lost",
  orderBy: "Order",
  otherTable: "The other table",
  rows: "Rows",
  view: "View",
};
const L = TABLE_LABELS;

type Column = {
  id: string;
  name: string;
  kind: ColumnKind;
  choices?: { id: string; name: string; tone: ChoiceTone }[];
  otherTable?: { id: string; title: string | null };
};
type View = {
  id: string;
  name: string;
  kind: ViewKind;
  madeOf: string | null;
  hidden: string[];
  filters: { column: string; how: Comparison; value?: string | number | string[] }[];
  orderBy: string | null;
  descending: boolean;
};
type Table = {
  id: string;
  title: string;
  columns: Column[];
  views: View[];
  inCalendar: string | null;
  deletedColumns: { id: string; name: string }[];
};
type Row = { id: string; title: string; values: Data };

export const tableName = (title: unknown) => (title as string) || "Table without a name";
const rowName = (row: Pick<Row, "title">) => row.title || "Row without a name";
const count = (n: number, one: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : `${one}s`}`;

const choicesOf = (column: Column, between: string) =>
  (column.choices ?? []).map((c) => `${c.name} (${TONE_WORDS[c.tone]})`).join(between);
function columnWords(column: Column): string {
  const more = column.choices
    ? choicesOf(column, ", ")
    : column.otherTable && tableName(column.otherTable.title);
  return `${column.name}: ${KIND_WORDS[column.kind]}${more ? `, ${more}` : ""}`;
}

const filterWords = (view: View) =>
  view.filters
    .map(({ column, how, value }) => {
      const said = [value ?? []].flat().map((one) => (one === "me" ? "whoever looks" : String(one)));
      return [column, COMPARISON_WORDS[how], said.join(" or ")].filter(Boolean).join(" ");
    })
    .join("\n");
const orderWords = ({ orderBy, descending }: View) =>
  orderBy ? `${orderBy}${descending ? ", the last first" : ""}` : "As the rows were added";

const PARTS: [string, (view: View) => string][] = [
  ["Name", (v) => v.name],
  [L.column!, (v) => v.madeOf ?? ""],
  [L.filters!, filterWords],
  [L.orderBy!, orderWords],
  [L.hidden!, (v) => v.hidden.join(", ")],
];
const viewWords = (view: View) =>
  [
    `${view.name}: ${VIEW_WORDS[view.kind]}`,
    ...PARTS.slice(1).flatMap(([label, words]) => {
      const said = words(view);
      return said && !(label === L.orderBy && !view.orderBy)
        ? [`${label}: ${said.replaceAll("\n", ", ")}`]
        : [];
    }),
  ].join("\n");

const changed = (label: string, before: string, after: string): ChangeField[] =>
  before === after ? [] : [{ label, ...shown(before, after) }];
const added = (label: string, after: string): ChangeField => ({ label, ...shown(null, after) });

/** The names in their order, of those that are there before and after. */
function ordered(
  label: string,
  before: { id: string; name: string }[],
  after: { id: string; name: string }[],
) {
  const [was, is] = [before, after].map((list, n) =>
    list.filter((x) => [after, before][n]!.some((y) => y.id === x.id)),
  );
  return was!.some((x, n) => x.id !== is![n]!.id)
    ? changed(label, before.map((x) => x.name).join(", "), after.map((x) => x.name).join(", "))
    : [];
}

function columnFields(before: Table, after: Table): ChangeField[] {
  // A column with another kind is a new one under the same name.
  const same = (column: Column, list: Column[]) =>
    list.find((c) => c.id === column.id) ?? list.find((c) => c.name === column.name);
  const gone = before.columns.filter((c) => !same(c, after.columns));
  const fields = after.columns.flatMap((column, n) => {
    const old = same(column, before.columns);
    if (!old) {
      const next = after.columns[n + 1];
      return [added("New column", `${columnWords(column)}${next ? `\nIn front of ${next.name}` : ""}`)];
    }
    return [
      ...changed("Name", old.name, column.name),
      ...changed("Kind", KIND_WORDS[old.kind], KIND_WORDS[column.kind]),
      ...(column.choices ? changed(L.choices!, choicesOf(old, "\n"), choicesOf(column, "\n")) : []),
    ];
  });
  const both = [...gone, ...after.columns.filter((c) => !same(c, before.columns))].filter(
    (c) => c.otherTable,
  );
  return [
    ...gone.map((column) => added("Deleted", columnWords(column))),
    ...fields,
    ...both.map((c) =>
      added(
        gone.includes(c) ? "Deleted in the other table too" : "The other table gets a column too",
        tableName(c.otherTable!.title),
      ),
    ),
    ...ordered("Order of the columns", before.columns, after.columns),
  ];
}

function viewFields(before: Table, after: Table, own: string | undefined): ChangeField[] {
  const gone = before.views.filter((v) => !after.views.some((x) => x.id === v.id));
  return [
    ...gone.map((view) => added("Deleted", viewWords(view))),
    ...after.views.flatMap((view) => {
      const old = before.views.find((v) => v.id === view.id);
      if (!old) return [added("New view", viewWords(view))];
      return PARTS.flatMap(([label, words]) =>
        changed(view.id === own ? label : `${label}, in the view "${view.name}"`, words(old), words(view)),
      );
    }),
    ...ordered("Order of the views", before.views, after.views),
  ];
}

const inCalendar = ({ inCalendar: column }: Table) => (column ? `On the day in ${column}` : "Not in it");
const tableFields = (before: Table, after: Table, own?: string): ChangeField[] => [
  ...columnFields(before, after),
  ...viewFields(before, after, own),
  ...changed("In the Calendar", inCalendar(before), inCalendar(after)),
];

/** A value as list_table_rows gives it. */
function valueWords(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (value === true) return "Yes";
  if (Array.isArray(value))
    return value.map((one) => (typeof one === "string" ? one : rowName(one as Row))).join(", ");
  if (typeof value === "object") return ((value as Data).title as string) || "A post without a title";
  return String(value);
}
/** What a row has in its table, a line for each column. */
export const rowWords = (values: Data) =>
  Object.entries(values)
    .map(([column, value]) => `${column}: ${valueWords(value)}`)
    .join("\n");

const newRows = (rows: Row[]): ChangeField[] => {
  if (rows.length === 0) return [];
  if (rows.length === 1)
    return [added("New row", [rowName(rows[0]!), rowWords(rows[0]!.values)].filter(Boolean).join("\n"))];
  const line = (row: Row) =>
    [rowName(row), rowWords(row.values).replaceAll("\n", ", ")].filter(Boolean).join(". ");
  return [added(`New rows: ${rows.length}`, rows.map(line).join("\n"))];
};

/** The cells of a row that are different then. */
function rowFields(before: Row, after: Row, alone: boolean): ChangeField[] {
  const cells: [string, string, string][] = [
    ["Name", rowName(before), rowName(after)],
    ...[...new Set([...Object.keys(before.values), ...Object.keys(after.values)])].map(
      (column): [string, string, string] => [
        column,
        valueWords(before.values[column]),
        valueWords(after.values[column]),
      ],
    ),
  ];
  const others = cells.filter(([, was, is]) => was !== is);
  if (alone) return others.flatMap((cell) => changed(...cell));
  const side = (n: 1 | 2) => others.map((cell) => `${cell[0]}: ${cell[n] || "Empty"}`).join("\n");
  return changed(rowName(before), side(1), side(2));
}

async function rowsNow(r: Reader, tableId: string, ids: readonly string[]): Promise<Row[]> {
  const found = ids.length > 0 ? await rowsById(r.studio.db, r.caller.session, tableId, ids) : null;
  return (found?.rows ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    values: valuesOut(found!.table.columns, row, found!.names),
  }));
}

/** The rows of the table that the input names. */
const rowsIn = (input: Data): string[] =>
  typeof input.rowId === "string"
    ? [input.rowId]
    : ((input.rows as { id?: string }[] | undefined) ?? []).flatMap((row) => row.id ?? []);

export const tableTarget: FindTarget = async (r, input, operation) => {
  const id = String(input.id);
  const read = await r.read("get_table", { id });
  if (!read.ok) return { error: read.error };
  const before = read.data as unknown as Table;
  const ids = rowsIn(input);
  const rows = await rowsNow(r, id, ids);

  const tried = await tryOut(r, operation, input, async (then, answer) => {
    const after = (await then.read("get_table", { id })) as { data: Data };
    const made = (answer.rowIds as string[] | undefined) ?? [];
    return {
      after: after.data as unknown as Table,
      lost: (answer.lost as number | undefined) ?? 0,
      comesBack: "restoreId" in answer,
      made: await rowsNow(then, id, made),
      rows: await rowsNow(then, id, ids),
    };
  });
  if ("error" in tried) return tried;
  const { after, lost, made } = tried;

  const named = (list: { id: string; name: string }[], given: unknown) =>
    list.find((x) => x.id === given) ??
    list.find((x) => x.name.toLowerCase() === String(given).trim().toLowerCase());
  const { path } = operation.http;
  const view = path.includes("{view}") ? named(before.views, input.view) : undefined;
  const part = path.includes("{column}")
    ? named(before.columns, input.column)
    : path.includes("{columnId}")
      ? before.deletedColumns.find((c) => c.id === input.columnId)
      : view;
  const one = path.includes("{rowId}")
    ? rowName(rows[0]!)
    : ids.length === 1
      ? rowName(rows[0]!)
      : part?.name;
  const still = view && after.views.some((v) => v.id === view.id);
  return {
    item: one === undefined ? tableName(before.title) : `"${one}" in ${tableName(before.title)}`,
    link: ids.length === 1 ? `/docs/${ids[0]!}` : `/docs/${id}${still ? `?view=${view.id}` : ""}`,
    before: {},
    revision: null,
    said: Object.keys(input),
    also: [
      ...tableFields(before, after, view?.id),
      ...(lost > 0
        ? [
            added(
              "Values that are lost",
              `In ${count(lost, "row")}${tried.comesBack ? ". They can be brought back for a day." : ""}`,
            ),
          ]
        : []),
      ...newRows(made),
      ...tried.rows.flatMap((row, n) => rowFields(rows[n]!, row, ids.length === 1)),
    ],
  };
};

export const newTableTarget: FindTarget = async (r, input, operation) => {
  const parent = typeof input.parentId === "string" ? await r.read("get_doc", { id: input.parentId }) : null;
  if (parent && !parent.ok) return missing("The doc it should go into");
  const tried = await tryOut(r, operation, input, async (then, answer) => {
    const id = answer.id as string;
    const made = (await then.read("get_table", { id })) as { data: Data };
    return {
      table: made.data as unknown as Table,
      rows: await rowsNow(then, id, answer.rowIds as string[]),
    };
  });
  if ("error" in tried) return tried;
  const { table, rows } = tried;
  return {
    item: null,
    link: null,
    before: {},
    revision: null,
    said: Object.keys(input),
    also: [
      added("Name", tableName(table.title)),
      ...(parent ? [added("Inside", (parent.data.title as string) || "Doc without a title")] : []),
      ...(table.columns.length > 0 ? [added(L.columns!, table.columns.map(columnWords).join("\n"))] : []),
      ...newRows(rows),
    ],
  };
};
