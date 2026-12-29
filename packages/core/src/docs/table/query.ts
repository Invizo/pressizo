import { and, asc, sql, type SQL } from "drizzle-orm";
import { docRowLinks, docs, members } from "../../db/schema";
import { NAME_COLUMN, type Column } from "./columns";
import { columnOf, ME, TODAY, type Filter, type Sort } from "./views";

/**
 * Filters, order and sums of a table in Postgres. Every comparison is one of a fixed list, and whatever a member
 * typed goes in as a parameter. Values are checked before they are stored, but nothing here fails on one that is not
 * what its column says, because a column can change its kind.
 */

const cell = (column: Column) => sql`(${docs.values} -> ${column.id}::text)`;
const words = (column: Column): SQL =>
  column.id === NAME_COLUMN ? sql`nullif(${docs.title}, '')` : sql`(${docs.values} ->> ${column.id}::text)`;
const list = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
const choiceIds = (column: Column) => (column.choices ?? []).map((c) => c.id);

/** The value of one choice, or null when it was taken away since. */
const choiceWords = (column: Column): SQL => {
  const ids = choiceIds(column);
  return ids.length === 0
    ? sql`null::text`
    : sql`case when ${words(column)} in (${list(ids)}) then ${words(column)} end`;
};
const hasOneOf = (column: Column, ids: readonly string[]): SQL =>
  ids.length === 0
    ? sql`false`
    : sql`exists (select 1 from jsonb_array_elements_text(
        case when jsonb_typeof(${cell(column)}) = 'array' then ${cell(column)} else '[]'::jsonb end) one
        where one in (${list(ids)}))`;

const amount = (column: Column): SQL =>
  sql`case when jsonb_typeof(${cell(column)}) = 'number' then ${words(column)}::numeric end`;
const ticked = (column: Column): SQL => sql`coalesce(${cell(column)} = 'true'::jsonb, false)`;
const day = (column: Column): SQL => sql`(${words(column)} collate "C")`;

/** Whether a row is linked to one that is still there, and that the same members see. */
function linked(column: Column): SQL {
  const [here, there] = column.side === "b" ? [docRowLinks.b, docRowLinks.a] : [docRowLinks.a, docRowLinks.b];
  return sql`exists (select 1 from ${docRowLinks} join docs other on other.id = ${there}
    where ${docRowLinks.link} = ${column.link ?? ""} and ${here} = ${docs.id} and other.deleted_at is null
      and other.private_to is not distinct from ${docs}.private_to)`;
}

function filled(column: Column): SQL {
  switch (column.kind) {
    case "choice":
      return sql`(${choiceWords(column)}) is not null`;
    case "choices":
      return hasOneOf(column, choiceIds(column));
    case "tick":
      return ticked(column);
    case "rows":
      return linked(column);
    default:
      return sql`${words(column)} is not null`;
  }
}

export type Looker = {
  /** The member who looks, for "me". */ me: string;
  /** The day it is for the team. */ today: string;
};

const like = (value: unknown) => `%${String(value).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function filterSql(column: Column, { how, value }: Filter, looker: Looker): SQL {
  const ids = () => (value as string[]).map((id) => (id === ME ? looker.me : id));
  const wanted = value === TODAY ? looker.today : String(value);
  switch (how) {
    case "empty":
      return sql`not (${filled(column)})`;
    case "filled":
      return filled(column);
    case "on":
      return ticked(column);
    case "off":
      return sql`not ${ticked(column)}`;
    case "contains":
      return sql`coalesce(${words(column)}, '') ilike ${like(value)}`;
    case "contains_not":
      return sql`coalesce(${words(column)}, '') not ilike ${like(value)}`;
    case "any_of":
      return column.kind === "choices" ? hasOneOf(column, ids()) : sql`${words(column)} in (${list(ids())})`;
    case "none_of":
      return column.kind === "choices"
        ? sql`not ${hasOneOf(column, ids())}`
        : sql`coalesce(${words(column)}, '') not in (${list(ids())})`;
    case "over":
      return sql`${amount(column)} > ${String(value)}::numeric`;
    case "under":
      return sql`${amount(column)} < ${String(value)}::numeric`;
    case "before":
      return sql`${day(column)} < ${wanted}`;
    case "after":
      return sql`${day(column)} > ${wanted}`;
    case "is":
      if (column.kind === "number") return sql`${amount(column)} = ${String(value)}::numeric`;
      if (column.kind === "date") return sql`${day(column)} = ${wanted}`;
      return sql`lower(${words(column)}) = lower(${wanted})`;
  }
}

/** Rows that every filter lets through. */
export function filtersSql(
  columns: readonly Column[],
  filters: readonly Filter[],
  looker: Looker,
): SQL | undefined {
  return and(
    ...filters.flatMap((filter) => {
      const column = columnOf(columns, filter.column);
      return column ? [sql`(${filterSql(column, filter, looker)})`] : [];
    }),
  );
}

/** What a column is put in order by. Null where there is nothing, and those come last in both directions. */
function orderOf(column: Column): SQL | null {
  const place = (value: SQL) => {
    const ids = choiceIds(column);
    return ids.length === 0
      ? null
      : sql`case ${value} ${sql.join(
          ids.map((id, i) => sql`when ${id} then ${sql.raw(String(i))}`),
          sql` `,
        )} end`;
  };
  switch (column.kind) {
    case "text":
    case "link":
      return sql`lower(${words(column)})`;
    case "number":
      return amount(column);
    case "date":
      return day(column);
    case "tick":
      return sql`(not ${ticked(column)})`;
    case "choice":
      return place(words(column));
    case "choices": {
      const each = place(sql`one`);
      return each
        ? sql`(select min(${each}) from jsonb_array_elements_text(
            case when jsonb_typeof(${cell(column)}) = 'array' then ${cell(column)} else '[]'::jsonb end) one)`
        : null;
    }
    case "person":
      return sql`(select lower(coalesce(nullif(${members.name}, ''), ${members.email})) from ${members}
        where ${members.id}::text = ${words(column)})`;
    case "post":
    case "rows":
      return null;
  }
}

/** The order of a view. Rows that are alike keep the order they were added in. */
export function sortSql(columns: readonly Column[], sort: Sort | null): SQL[] {
  const column = sort ? columnOf(columns, sort.column) : undefined;
  const by = column ? orderOf(column) : null;
  const added = [asc(docs.position), asc(docs.id)];
  return by ? [sort!.down ? sql`${by} desc nulls last` : sql`${by} asc nulls last`, ...added] : added;
}

/** What makes the columns of a board, or the days of a calendar. */
export const groupSql = (column: Column): SQL<string | null> =>
  (column.kind === "choice" ? choiceWords(column) : words(column)) as SQL<string | null>;

export const sumSql = (column: Column): SQL<string | null> =>
  sql<string | null>`sum(${amount(column)})::text`;
