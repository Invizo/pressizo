import { isUuid } from "../schema";
import {
  NAME_COLUMN,
  readValue,
  TABLE_LIMITS,
  type CellValue,
  type Column,
  type ColumnKind,
} from "./columns";

/** How a table is looked at: which columns, which rows, in which order. Views are the same for everybody. */

export const VIEW_KINDS = ["table", "board", "calendar", "list"] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

export const COMPARISONS = [
  "contains",
  "contains_not",
  "is",
  "any_of",
  "none_of",
  "over",
  "under",
  "before",
  "after",
  "on",
  "off",
  "empty",
  "filled",
] as const;
export type Comparison = (typeof COMPARISONS)[number];

export type Filter = {
  /** The number of a column, or "name". */
  column: string;
  how: Comparison;
  /** Words, a number, a day or "today", or a list of choices or members with "me" for whoever looks. */
  value?: string | number | string[];
};
export type Sort = { column: string; down: boolean };

export type View = {
  id: string;
  kind: ViewKind;
  name: string;
  /** Columns this view leaves out. */
  hidden: string[];
  filters: Filter[];
  sort: Sort | null;
  /** The choice or person the columns of a board stand for. */
  group: string | null;
  /** The column of dates of a calendar. */
  date: string | null;
};

export const ME = "me";
export const TODAY = "today";

const WORDS = ["contains", "contains_not", "is", "empty", "filled"] as const;
const LISTS = ["any_of", "none_of", "empty", "filled"] as const;
const NAME: Column = { id: NAME_COLUMN, kind: "text", name: "Name" };

/** Which comparisons a kind has. The first one is offered first. */
export const COMPARISONS_OF: Record<ColumnKind, readonly Comparison[]> = {
  text: WORDS,
  link: WORDS,
  number: ["is", "over", "under", "empty", "filled"],
  choice: LISTS,
  choices: LISTS,
  person: LISTS,
  date: ["is", "before", "after", "empty", "filled"],
  tick: ["on", "off"],
  post: ["filled", "empty"],
  rows: ["filled", "empty"],
};
const NEEDS_NOTHING: readonly Comparison[] = ["on", "off", "empty", "filled"];
export const needsValue = (how: Comparison) => !NEEDS_NOTHING.includes(how);

/** Kinds a view can be put in order by. A post and rows of another table have no order of their own. */
export const canSort = (kind: ColumnKind) => kind !== "post" && kind !== "rows";
/** Kinds that make the columns of a board. */
export const canGroup = (kind: ColumnKind) => kind === "choice" || kind === "person";

/** The column a filter or an order is about. The name is one of them. */
export const columnOf = (columns: readonly Column[], id: string): Column | undefined =>
  id === NAME_COLUMN ? NAME : columns.find((c) => c.id === id);

/** A filter as it is stored, or null when it does not fit its column. */
export function readFilter(columns: readonly Column[], given: unknown): Filter | null {
  if (typeof given !== "object" || given === null) return null;
  const { column: id, how, value } = given as Record<string, unknown>;
  const column = typeof id === "string" ? columnOf(columns, id) : undefined;
  if (!column || !(COMPARISONS_OF[column.kind] as readonly unknown[]).includes(how)) return null;
  const filter = { column: column.id, how: how as Comparison };
  if (!needsValue(filter.how)) return filter;
  if (filter.how === "any_of" || filter.how === "none_of") {
    const list = (Array.isArray(value) ? value : [value]).map((one) => {
      if (column.kind === "person") return one === ME || isUuid(one) ? one : null;
      return column.choices?.some((c) => c.id === one) ? one : null;
    });
    return list.length === 0 || list.includes(null)
      ? null
      : { ...filter, value: [...new Set(list as string[])] };
  }
  if (column.kind === "date" && value === TODAY) return { ...filter, value };
  // Words to look for are not an address, so the column of addresses takes them as they are.
  const read = readValue(column.kind === "link" ? NAME : column, value);
  return read.ok && read.value !== null ? { ...filter, value: read.value as string | number } : null;
}

export const readFilters = (columns: readonly Column[], given: unknown): Filter[] | null => {
  if (!Array.isArray(given) || given.length > TABLE_LIMITS.filters) return null;
  const read = given.map((one) => readFilter(columns, one));
  return read.includes(null) ? null : (read as Filter[]);
};

/** The parts of a view that still have their column. A choice that was taken away leaves its filter. */
export function heldView(view: View, columns: readonly Column[]): View {
  const kindOf = (id: string | null) => (id ? columnOf(columns, id)?.kind : undefined);
  const held = (filter: Filter): Filter | null => {
    const column = columnOf(columns, filter.column);
    if (!column) return null;
    if (!Array.isArray(filter.value) || !column.choices) return readFilter(columns, filter);
    const left = filter.value.filter((id) => column.choices!.some((c) => c.id === id));
    return left.length > 0 ? readFilter(columns, { ...filter, value: left }) : null;
  };
  const [sort, group, date] = [kindOf(view.sort?.column ?? null), kindOf(view.group), kindOf(view.date)];
  return {
    ...view,
    hidden: view.hidden.filter((id) => columns.some((c) => c.id === id)),
    filters: view.filters.map(held).filter((f): f is Filter => f !== null),
    sort: sort && canSort(sort) ? view.sort : null,
    group: group && canGroup(group) ? view.group : null,
    date: date === "date" ? view.date : null,
  };
}

/** The views that sort, filter or group by a column, or show its days. */
export const viewsUsing = (views: readonly View[], column: string): View[] =>
  views.filter(
    (v) =>
      v.sort?.column === column ||
      v.group === column ||
      v.date === column ||
      v.filters.some((f) => f.column === column),
  );

export type NewRow = { title: string; values: Record<string, CellValue> };

/** What a new row needs to be seen in a view with filters. What a filter does not say is left empty. */
export function rowFor(
  filters: readonly Filter[],
  columns: readonly Column[],
  me: string,
  today: string,
): NewRow {
  const row: NewRow = { title: "", values: {} };
  for (const { column: id, how, value } of filters) {
    const column = columnOf(columns, id);
    if (!column) continue;
    let wanted: CellValue | null = null;
    if (how === "on") wanted = true;
    else if (how === "any_of") {
      const first = (value as string[])[0]!;
      const one = first === ME ? me : first;
      wanted = column.kind === "choices" ? [one] : one;
    } else if (how === "is" || how === "contains")
      wanted = value === TODAY ? today : (value as string | number);
    if (wanted === null) continue;
    if (id === NAME_COLUMN) row.title = String(wanted);
    // Words to look for in an address are no address.
    else if (column.kind !== "link") row.values[id] = wanted;
  }
  return row;
}
