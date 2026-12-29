import { and, desc, eq, getTableColumns, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { activityLog, activityWords, apps, members } from "../db/schema";
import { DOC_PERMISSION } from "../docs/access";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import { scopedApps } from "../rbac/scope";
import type { ActivityFilter, ActivityPlace } from "./filter";

export * from "./filter";

export const PAGE_SIZE = 50;
/** An export holds at most this many rows; the page says so when the filter matches more. */
export const EXPORT_LIMIT = 10_000;
/** Matching entries are counted up to here. An exact count of millions reads every one of them on each page view. */
export const COUNT_LIMIT = EXPORT_LIMIT;

/** The conditions of a filter, without the apps in reach: `matching` adds those. */
function conditions(filter: ActivityFilter, timeZone: string): SQL[] {
  const parts: SQL[] = [];
  if (filter.memberId) parts.push(eq(activityLog.memberId, filter.memberId));
  if (filter.action) parts.push(eq(activityLog.action, filter.action));
  if (filter.app) parts.push(eq(activityLog.appSlug, filter.app));
  if (filter.from) {
    parts.push(gte(activityLog.at, sql`(${filter.from}::date)::timestamp at time zone ${timeZone}`));
  }
  if (filter.to) {
    parts.push(lt(activityLog.at, sql`((${filter.to}::date + 1))::timestamp at time zone ${timeZone}`));
  }
  if (filter.words) {
    parts.push(sql`${activityWords} ilike ${`%${filter.words.replace(/[\\%_]/g, "\\$&")}%`}`);
  }
  return parts;
}

const list = (values: readonly string[]) =>
  sql`array[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::text[]`;

const ORDER = {
  newest: sql`order by at desc, id desc`,
  oldest: sql`order by at, id`,
};

const filteredBy = (parts: readonly SQL[]) => (parts.length ? sql`where ${and(...parts)}` : sql``);

/**
 * Reads once for a member who reaches every app, and once for each app otherwise. Each app is then a short read from
 * its index, where one condition for all of them would read and sort every entry these apps ever had.
 */
function perApp(reach: readonly string[] | null, read: (own: readonly SQL[]) => SQL): SQL {
  if (reach === null) return read([]);
  return sql`select found.* from unnest(${list(reach)}) as reach(app)
    cross join lateral (${read([sql`${activityLog.appSlug} = reach.app`])}) as found`;
}

/** The first matching entries in one order, at most `limit`. */
function matching(
  reach: readonly string[] | null,
  parts: readonly SQL[],
  limit: number,
  order: keyof typeof ORDER = "newest",
): SQL {
  const rows = perApp(
    reach,
    (own) =>
      sql`select * from ${activityLog} ${filteredBy([...own, ...parts])} ${ORDER[order]} limit ${limit}`,
  );
  return reach === null ? rows : sql`${rows} ${ORDER[order]} limit ${limit}`;
}

/** Counts without reading the entries themselves where an index has the answer, and stops one past the limit. */
function counting(reach: readonly string[] | null, parts: readonly SQL[]): SQL {
  const enough = COUNT_LIMIT + 1;
  const rows = perApp(
    reach,
    (own) => sql`select 1 from ${activityLog} ${filteredBy([...own, ...parts])} limit ${enough}`,
  );
  return sql`select count(*)::int as n from (select 1 from (${rows}) as every_one limit ${enough}) as counted`;
}

/** Entries before or after one entry, in the order of the page. Entries of one transaction share their time. */
const beside = (id: number, side: "before" | "after"): SQL =>
  sql`(${activityLog.at}, ${activityLog.id}) ${side === "before" ? sql`<` : sql`>`}
    ((select place.at from ${activityLog} as place where place.id = ${id}), ${id})`;

export type ActivityRow = typeof activityLog.$inferSelect & {
  /** The member's name today (their email while they have none); null when the entry points to no known member. */
  memberName: string | null;
  /** The app's name; null when the entry has no app, or one the Studio no longer knows. */
  appName: string | null;
};

/** The entries `matching` found, newest first, with the names that belong to them. */
const entries = (db: Pick<Db, "select">, found: SQL): Promise<ActivityRow[]> =>
  db
    .select({
      ...getTableColumns(activityLog),
      memberName: sql<string | null>`coalesce(nullif(${members.name}, ''), ${members.email})`,
      appName: apps.name,
    })
    .from(activityLog)
    .leftJoin(members, eq(members.id, activityLog.memberId))
    .leftJoin(apps, eq(apps.slug, activityLog.appSlug))
    .where(inArray(activityLog.id, sql`(select found.id from (${found}) as found)`))
    .orderBy(desc(activityLog.at), desc(activityLog.id));

export type ActivityPage = {
  rows: ActivityRow[];
  /** How many entries match, counted up to COUNT_LIMIT. */
  total: number;
  /** True when more than `total` entries match. */
  capped: boolean;
  /** The entry to continue from towards newer or older ones; null when there are none on that side. */
  newer: number | null;
  older: number | null;
};

export async function queryActivity(
  db: Pick<Db, "select" | "execute">,
  session: GuardSession,
  filter: ActivityFilter,
  place: ActivityPlace,
  timeZone: string,
): Promise<ActivityPage> {
  const reach = scopedApps(session);
  const parts = conditions(filter, timeZone);
  const [page, counted] = await Promise.all([
    readPage(db, reach, parts, place),
    db.execute<{ n: number }>(counting(reach, parts)),
  ]);
  const n = counted[0]?.n ?? 0;
  return { ...page, total: Math.min(n, COUNT_LIMIT), capped: n > COUNT_LIMIT };
}

/** One entry more than a page is read, which tells whether the log goes on. */
async function readPage(
  db: Pick<Db, "select">,
  reach: readonly string[] | null,
  parts: readonly SQL[],
  place: ActivityPlace,
): Promise<Pick<ActivityPage, "rows" | "newer" | "older">> {
  const size = PAGE_SIZE + 1;
  if (place && "after" in place) {
    const rows = await entries(db, matching(reach, [...parts, beside(place.after, "after")], size, "oldest"));
    // Less than a page is left: the newest entries, as a full page.
    if (rows.length < size) return readPage(db, reach, parts, null);
    const shown = rows.slice(1);
    return { rows: shown, newer: shown[0]!.id, older: shown.at(-1)!.id };
  }
  const from = place ? [...parts, beside(place.before, "before")] : parts;
  const rows = await entries(db, matching(reach, from, size));
  if (place && rows.length === 0) return readPage(db, reach, parts, null);
  const shown = rows.slice(0, PAGE_SIZE);
  return {
    rows: shown,
    newer: place ? shown[0]!.id : null,
    older: rows.length > PAGE_SIZE ? shown.at(-1)!.id : null,
  };
}

/** The entries before one the caller has already seen, newest first. New entries move nothing. */
export async function activityBefore(
  db: Pick<Db, "select">,
  session: GuardSession,
  filter: ActivityFilter,
  before: number | null,
  limit: number,
  timeZone: string,
): Promise<ActivityRow[]> {
  const parts = conditions(filter, timeZone);
  // A tool without the scope for docs would read their titles here.
  if (session.tool && !effectivePermissions(session).includes(DOC_PERMISSION))
    parts.push(sql`${activityLog.targetType} is distinct from 'doc'`);
  if (before !== null) parts.push(beside(before, "before"));
  return entries(db, matching(scopedApps(session), parts, limit));
}

/** Every entry the filter matches (up to the export limit), newest first. */
export async function exportActivity(
  db: Pick<Db, "select">,
  session: GuardSession,
  filter: ActivityFilter,
  timeZone: string,
): Promise<{ rows: ActivityRow[]; truncated: boolean }> {
  const rows = await entries(
    db,
    matching(scopedApps(session), conditions(filter, timeZone), EXPORT_LIMIT + 1),
  );
  return { rows: rows.slice(0, EXPORT_LIMIT), truncated: rows.length > EXPORT_LIMIT };
}

export type FilterOptions = {
  members: { id: string; label: string }[];
  actions: string[];
  apps: { slug: string; name: string }[];
};

type Listed = typeof activityLog.memberId | typeof activityLog.action | typeof activityLog.appSlug;

/**
 * The different values of a column, as `v`. It steps from one value to the next in the column's index, so the cost
 * follows the number of values and not the number of entries; `select distinct` reads the whole log.
 */
function valuesOf(column: Listed, reach: readonly string[] | null): SQL {
  const own = reach === null ? sql`` : sql`${activityLog.appSlug} = reach.app and`;
  const walk = sql`with recursive step(v) as (
      (select ${column} from ${activityLog} where ${own} ${column} is not null order by ${column} limit 1)
      union all
      select (select ${column} from ${activityLog} where ${own} ${column} > step.v order by ${column} limit 1)
      from step where step.v is not null
    ) select v from step where v is not null`;
  if (reach === null) return walk;
  return sql`select distinct walked.v from unnest(${list(reach)}) as reach(app) cross join lateral (${walk}) as walked`;
}

/** What the filter menus offer: only values that appear in entries this viewer may see. */
export async function activityFilterOptions(
  db: Pick<Db, "execute">,
  session: GuardSession,
): Promise<FilterOptions> {
  const reach = scopedApps(session);
  const ofMember = [sql`${activityLog.memberId} = person.v`];
  const [people, actions, appRows] = await Promise.all([
    // The name on the newest entry, for members who were removed as well.
    db.execute<{ id: string; label: string | null }>(sql`
      select person.v as id, coalesce(nullif(newest.actor_name, ''), nullif(m.name, ''), newest.actor_email) as label
      from (${valuesOf(activityLog.memberId, reach)}) as person
      cross join lateral (${matching(reach, ofMember, 1)}) as newest
      left join ${members} as m on m.id = person.v`),
    db.execute<{ v: string }>(valuesOf(activityLog.action, reach)),
    db.execute<{ slug: string; name: string | null }>(sql`
      select used.v as slug, a.name from (${valuesOf(activityLog.appSlug, reach)}) as used
      left join ${apps} as a on a.slug = used.v`),
  ]);
  return {
    members: Array.from(people, (p) => ({ id: p.id, label: p.label ?? "Unknown member" })).sort((a, b) =>
      a.label.localeCompare(b.label),
    ),
    actions: Array.from(actions, (a) => a.v).sort(),
    apps: Array.from(appRows, (a) => ({ slug: a.slug, name: a.name ?? a.slug })).sort((a, b) =>
      a.slug < b.slug ? -1 : 1,
    ),
  };
}
