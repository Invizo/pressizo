/** The filter of the activity log and its address. No database code, so the filter bar in the browser uses it too. */

export type ActivityFilter = {
  memberId?: string;
  action?: string;
  app?: string;
  /** Inclusive days, YYYY-MM-DD, read in the workspace time zone. */
  from?: string;
  to?: string;
  /** Text that the target, the person's name or address, or the IP address contains. */
  words?: string;
};

/** Where a page of entries begins: next to an entry of the page before, by its ID. Null is the newest entries. */
export type ActivityPlace = { before: number } | { after: number } | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN = /^[A-Za-z0-9._-]{1,80}$/;
const ENTRY = /^[1-9]\d{0,14}$/;

const validDay = (s: string): boolean =>
  DAY.test(s) &&
  !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
  new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** The search index holds groups of three characters, so shorter text would read the whole log. */
export const searchable = (s: string): boolean =>
  s.length <= 80 && !/\p{Cc}/u.test(s) && (s.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 3;

type Params = { get(name: string): string | null };

/** Reads the filter and the place from a query string. Anything malformed is ignored rather than trusted. */
export function parseActivityParams(params: Params): { filter: ActivityFilter; place: ActivityPlace } {
  const pick = (name: string, ok: (v: string) => boolean): string | undefined => {
    const v = params.get(name)?.trim();
    return v && ok(v) ? v : undefined;
  };
  const filter: ActivityFilter = {};
  const memberId = pick("member", (v) => UUID.test(v));
  const action = pick("action", (v) => TOKEN.test(v));
  const app = pick("app", (v) => TOKEN.test(v));
  const from = pick("from", validDay);
  const to = pick("to", validDay);
  const words = pick("q", searchable);
  if (memberId) filter.memberId = memberId;
  if (action) filter.action = action;
  if (app) filter.app = app;
  if (from) filter.from = from;
  if (to) filter.to = to;
  if (words) filter.words = words;
  const before = pick("before", (v) => ENTRY.test(v));
  const after = pick("after", (v) => ENTRY.test(v));
  return {
    filter,
    place: before ? { before: Number(before) } : after ? { after: Number(after) } : null,
  };
}

/** The filter and the place as a query string, without the question mark. */
export function activityQuery(filter: ActivityFilter, place: ActivityPlace = null): string {
  const q = new URLSearchParams();
  if (filter.memberId) q.set("member", filter.memberId);
  if (filter.action) q.set("action", filter.action);
  if (filter.app) q.set("app", filter.app);
  if (filter.from) q.set("from", filter.from);
  if (filter.to) q.set("to", filter.to);
  if (filter.words) q.set("q", filter.words);
  for (const [name, id] of Object.entries(place ?? {})) q.set(name, String(id));
  return q.toString();
}
