import { formatInZone } from "@studio/core/blog/time";
import {
  NAME_COLUMN,
  postOf,
  valueWords,
  type CellValue,
  type Column,
  type ColumnKind,
} from "@studio/core/docs/table/columns";
import type { CellNames, TableRow } from "@studio/core/docs/table/rows";
import { tablesText as t } from "../tables-text";

/** How values look and how the keyboard moves between them. Nothing here touches the page. */

/** "Thu 24 Dec", with the year when it is another one than now. */
export const dayLabel = (day: string, today: string): string =>
  formatInZone(
    new Date(`${day}T12:00:00Z`),
    "UTC",
    day.slice(0, 4) === today.slice(0, 4) ? "EEE d MMM" : "EEE d MMM yyyy",
  );
export const longDay = (day: string): string =>
  formatInZone(new Date(`${day}T12:00:00Z`), "UTC", "EEEE d MMMM yyyy");

export const numberLabel = (value: number): string =>
  value.toLocaleString("en", { maximumFractionDigits: 10, useGrouping: true });

/** "www.example.com/shop" for an address. */
export const siteLabel = (address: string): string =>
  address
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/$/, "");

/** Until the server has named something that was just chosen. */
const NOT_YET = "…";

export function personName(id: string, names: CellNames): string {
  const found = names.people[id];
  if (!found) return NOT_YET;
  return found.state === "ok" ? found.name : t.cell.person.gone;
}
export function postLabel(value: string, names: CellNames): string {
  const { kind, id } = postOf(value);
  const found = names[kind][id];
  if (!found) return NOT_YET;
  if (found.state === "gone") return t.cell.post.gone;
  return found.state === "ok" ? found.title || t.cell.post.untitled : t.cell.post.notAllowed;
}

/** What a cell says in words: for a screen reader, for copying, and on the cards of a board. */
export function cellWords(
  column: Column,
  row: Pick<TableRow, "values" | "links">,
  names: CellNames,
  today: string,
): string {
  if (column.kind === "rows") {
    const linked = row.links[column.id];
    if (!linked) return "";
    const titles = linked.rows.map((r) => r.title || t.rows.untitled);
    const more = linked.total - linked.rows.length;
    return [...titles, ...(more > 0 ? [t.cell.more(more)] : [])].join(", ");
  }
  const value = row.values[column.id];
  if (value === undefined) return "";
  switch (column.kind) {
    case "person":
      return personName(value as string, names);
    case "post":
      return postLabel(value as string, names);
    case "date":
      return dayLabel(value as string, today);
    case "number":
      return numberLabel(value as number);
    case "tick":
      return t.cell.yes;
    default:
      return valueWords(column, value);
  }
}

/** What stands in the field when somebody starts to write in a cell. */
export const fieldWords = (value: CellValue | undefined): string =>
  value === undefined ? "" : String(value);

/** Kinds that are typed into the cell itself. The others open a list. */
export const isTyped = (kind: ColumnKind): boolean =>
  kind === "text" || kind === "number" || kind === "link" || kind === "date";

export type Spot = { row: string; column: string };

/** The cell a key leads to, or null when there is none that way. */
export function nextSpot(
  key: string,
  { row, column }: Spot,
  rows: readonly string[],
  columns: readonly string[],
  whole = false,
): Spot | null {
  const [r, c] = [rows.indexOf(row), columns.indexOf(column)];
  if (r < 0 || c < 0) return null;
  const at = (nr: number, nc: number): Spot | null =>
    rows[nr] === undefined || columns[nc] === undefined ? null : { row: rows[nr], column: columns[nc] };
  switch (key) {
    case "ArrowUp":
      return at(r - 1, c);
    case "ArrowDown":
      return at(r + 1, c);
    case "ArrowLeft":
      return at(r, c - 1);
    case "ArrowRight":
      return at(r, c + 1);
    case "Home":
      return at(whole ? 0 : r, 0);
    case "End":
      return at(whole ? rows.length - 1 : r, columns.length - 1);
    case "Tab":
      return c + 1 < columns.length ? at(r, c + 1) : at(r + 1, 0);
    case "ShiftTab":
      return c > 0 ? at(r, c - 1) : at(r - 1, columns.length - 1);
    default:
      return null;
  }
}

/** The words for both directions of an order, as they fit the kind. */
export function orderWords(kind: ColumnKind): { up: string; down: string } {
  const key =
    kind === "number"
      ? "number"
      : kind === "date"
        ? "date"
        : kind === "tick"
          ? "tick"
          : kind === "choice" || kind === "choices"
            ? "other"
            : "text";
  return { up: t.columns.up[key], down: t.columns.down[key] };
}

/** Columns of a view in their order, without those it hides. */
export const seenColumns = (columns: readonly Column[], hidden: readonly string[]): Column[] =>
  columns.filter((c) => !hidden.includes(c.id));

/** Rows by the value they have now, which can be another one than when they were counted at the server. */
export function byGroup<T extends TableRow & { group?: string | null }>(
  rows: readonly T[],
  column: Column,
  counted: readonly { key: string | null; total: number }[],
): Map<string | null, { rows: T[]; total: number }> {
  const groups = new Map<string | null, { rows: T[]; total: number }>();
  const of = (key: string | null) => {
    const known = groups.get(key);
    if (known) return known;
    const made = { rows: [] as T[], total: 0 };
    groups.set(key, made);
    return made;
  };
  for (const { key, total } of counted) of(key).total = total;
  for (const row of rows) {
    const now = (row.values[column.id] as string | undefined) ?? null;
    const group = of(now);
    group.rows.push(row);
    if (row.group === undefined) group.total += 1;
    else if (row.group !== now) {
      group.total += 1;
      const was = of(row.group);
      was.total = Math.max(0, was.total - 1);
    }
  }
  return groups;
}

export { NAME_COLUMN };
