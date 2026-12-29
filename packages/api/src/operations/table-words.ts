import type { DocPerson } from "@studio/core/docs/people";
import {
  isPostRef,
  NAME_COLUMN,
  postOf,
  TABLE_LIMITS,
  type CellValue,
  type Choice,
  type Column,
} from "@studio/core/docs/table/columns";
import {
  readValues,
  type BadValue,
  type CellNames,
  type NewRowInput,
  type TableRow,
} from "@studio/core/docs/table/rows";
import {
  columnOf,
  COMPARISONS_OF,
  ME,
  readFilter,
  type Filter,
  type View,
} from "@studio/core/docs/table/views";
import { OperationError } from "../operation";

/**
 * Tables in words. A program and a model know a column, a view, a choice and a person by the name that people read, so
 * each can be given by its name or its ID, and what is read can be sent back as it is.
 */

const LEFT = "Somebody who left";

const alike = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
const listed = (names: readonly string[]) =>
  names.length === 0 ? "nothing" : names.map((n) => `"${n}"`).join(", ");
const refuse = (status: number, code: string, message: string, field: string, hint: string) =>
  new OperationError(status, code, message, { problems: [{ field, message: hint }] });

/** A column by its name or its ID. "Name" is the one with the names of the rows. */
export function columnIn(columns: readonly Column[], given: string, field = "column"): Column {
  const name = columnOf(columns, NAME_COLUMN)!;
  const found = columnOf(columns, given) ?? [name, ...columns].find((c) => alike(c.name, given));
  if (found) return found;
  throw refuse(
    404,
    "no_column",
    `The table has no column "${given}".`,
    field,
    `It has ${listed([name.name, ...columns.map((c) => c.name)])}.`,
  );
}

/** A column that can be changed, so not the one with the names. */
export function ownColumnIn(columns: readonly Column[], given: string, field = "column"): Column {
  const column = columnIn(columns, given, field);
  if (column.id !== NAME_COLUMN) return column;
  throw refuse(
    422,
    "name_column",
    "The column with the names of the rows stays as it is.",
    field,
    "Choose another column.",
  );
}

export function viewIn(views: readonly View[], given: string, field = "view"): View {
  const found = views.find((v) => v.id === given) ?? views.find((v) => alike(v.name, given));
  if (found) return found;
  const hint = `It has ${listed(views.map((v) => v.name))}.`;
  throw refuse(404, "no_view", `The table has no view "${given}".`, field, hint);
}

/** Who reads and writes: "me" stands for them. */
export type Reading = { columns: readonly Column[]; people: readonly DocPerson[]; me: string };

function personIn({ people, me }: Reading, given: string, field: string): string {
  if (given === ME) return me;
  const known = people.find((p) => p.id === given);
  if (known) return known.id;
  const named = people.filter((p) => alike(p.name, given));
  if (named.length === 1) return named[0]!.id;
  throw refuse(
    422,
    "value",
    named.length > 1 ? `Several people are called "${given}".` : `Nobody in the team is called "${given}".`,
    field,
    "list_doc_people has everybody with their IDs.",
  );
}

/** What the services take for a value, which know people by their ID only. */
function cellIn(reading: Reading, column: Column, given: unknown, field: string): unknown {
  if (column.kind === "rows")
    throw refuse(
      422,
      "value",
      `${column.name}: rows of another table are linked with link_table_rows.`,
      field,
      "Leave this column out.",
    );
  if (column.kind === "person" && typeof given === "string" && given.trim())
    return personIn(reading, given, field);
  if (column.kind === "post" && typeof given === "object" && given !== null && "post" in given)
    return given.post;
  return given;
}

const hintFor = (column: Column | undefined, message: string) =>
  column?.choices ? `${message} It has ${listed(column.choices.map((c) => c.name))}.` : message;

/** What was wrong with values, for the one who sent them. */
export function badValues(columns: readonly Column[], wrong: readonly BadValue[], field: string) {
  const problems = wrong.map((one) => ({
    field: `${field}.${one.name}`,
    message: hintFor(
      columns.find((c) => c.id === one.column),
      one.message,
    ),
  }));
  return new OperationError(422, "value", `${wrong[0]!.name}: ${problems[0]!.message}`, { problems });
}

/** Rows as they are sent, checked before the first of them is stored. */
export function rowsIn(
  reading: Reading,
  rows: readonly { title?: string | undefined; values?: Record<string, unknown> | undefined }[],
): NewRowInput[] {
  return rows.map((row, n) => {
    const field = `rows.${n}.values`;
    const values: Record<string, unknown> = {};
    for (const [name, given] of Object.entries(row.values ?? {})) {
      const column = columnIn(reading.columns, name, `${field}.${name}`);
      if (column.id === NAME_COLUMN)
        throw refuse(
          422,
          "value",
          "The name of a row is its title.",
          `${field}.${name}`,
          "Send it as title.",
        );
      if (column.id in values)
        throw refuse(422, "value", `"${column.name}" is there twice.`, `${field}.${name}`, "Send it once.");
      values[column.id] = cellIn(reading, column, given, `${field}.${name}`);
    }
    const read = readValues(reading.columns, values);
    if (!read.ok) throw badValues(reading.columns, read.values ?? [], field);
    return { ...(row.title === undefined ? {} : { title: row.title }), values };
  });
}

export type FilterInput = { column: string; how: Filter["how"]; value?: string | number | string[] };

export function filtersIn(reading: Reading, given: readonly FilterInput[]): Filter[] {
  return given.map((one, n) => {
    const field = `filters.${n}`;
    const column = columnIn(reading.columns, one.column, `${field}.column`);
    const filter = { column: column.id, how: one.how, value: one.value as unknown };
    if (typeof one.value !== "number" && one.value !== undefined && ["any_of", "none_of"].includes(one.how))
      filter.value = [one.value].flat().map((word) => {
        if (column.kind === "person") return word === ME ? ME : personIn(reading, word, `${field}.value`);
        return column.choices?.find((c) => c.id === word || alike(c.name, word))?.id ?? word;
      });
    const read = readFilter(reading.columns, filter);
    if (read) return read;
    const allowed = COMPARISONS_OF[column.kind];
    throw refuse(
      422,
      "filter",
      `This filter does not fit the column "${column.name}".`,
      field,
      allowed.includes(one.how)
        ? hintFor(column, "Its value does not fit.")
        : `It takes ${allowed.join(", ")}.`,
    );
  });
}

/** Choices as they are sent. One with the name of a choice that is there is that choice, so its rows keep it. */
export const choicesIn = (
  known: readonly Choice[],
  given: readonly { id?: string | undefined; name: string; tone?: Choice["tone"] | undefined }[],
) =>
  given.map(({ id, name, tone }) => {
    const old = known.find((c) => c.id === id) ?? known.find((c) => alike(c.name, name));
    return { name, ...(old ? { id: old.id } : {}), ...(tone ? { tone } : {}) };
  });

const nameOfPerson = (names: CellNames, id: string) => {
  const found = names.people[id];
  return found?.state === "ok" ? found.name : LEFT;
};

function cellOut(column: Column, value: CellValue, names: CellNames): unknown {
  switch (column.kind) {
    case "choice":
      return column.choices?.find((c) => c.id === value)?.name ?? null;
    case "choices":
      return (value as string[]).flatMap((id) => column.choices?.find((c) => c.id === id)?.name ?? []);
    case "person":
      return nameOfPerson(names, value as string);
    case "post": {
      if (!isPostRef(value)) return null;
      const { kind, id } = postOf(value);
      const found = names[kind][id];
      return { post: value, title: found?.state === "ok" ? found.title : null };
    }
    default:
      return value;
  }
}

/** The values of a row by the names of its columns. Empty cells are left out. */
export function valuesOut(
  columns: readonly Column[],
  row: Pick<TableRow, "values"> & Partial<Pick<TableRow, "links">>,
  names: CellNames,
): Record<string, unknown> {
  const cells = columns.flatMap((column): [string, unknown][] => {
    if (column.kind === "rows") {
      const linked = row.links?.[column.id];
      return linked ? [[column.name, linked.rows]] : [];
    }
    const value = row.values[column.id];
    const said = value === undefined ? null : cellOut(column, value, names);
    return said === null ? [] : [[column.name, said]];
  });
  return Object.fromEntries(cells);
}

export function filterOut({ columns, people }: Reading, { column: id, how, value }: Filter) {
  const column = columnOf(columns, id)!;
  const word = (one: string) =>
    column.kind === "person"
      ? one === ME
        ? ME
        : (people.find((p) => p.id === one)?.name ?? LEFT)
      : (column.choices?.find((c) => c.id === one)?.name ?? one);
  return {
    column: column.name,
    how,
    ...(value === undefined ? {} : { value: Array.isArray(value) ? value.map(word) : value }),
  };
}

export const COLUMN_NAME_MAX = TABLE_LIMITS.name;
