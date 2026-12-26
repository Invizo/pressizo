import { inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { inAppScope, GUARD_MESSAGES, type GuardSession, type Refusal } from "./authorize";

/**
 * Scope-aware query helpers. List queries add `scopeCondition` to their WHERE clause so rows of
 * other apps are never read; single-row lookups pass the row through `inScopeOrNotFound`.
 */

/**
 * The apps allowed by both the member and a role (null means every app). A member with all apps
 * and a role limited to Gridora reaches only Gridora; two lists give the apps in both.
 */
export function effectiveScope(
  ...scopes: readonly (readonly string[] | null | undefined)[]
): string[] | null {
  let result: string[] | null = null;
  for (const scope of scopes) {
    if (scope == null) continue;
    result = result === null ? [...scope] : result.filter((app) => scope.includes(app));
  }
  return result;
}

/** The member's apps, or null for all of them. */
export function scopedApps(session: GuardSession): string[] | null {
  return session.member.appScope;
}

/** A WHERE condition limiting a table's app column to the member's apps; undefined when they reach every app. */
export function scopeCondition(session: GuardSession, appColumn: AnyColumn): SQL | undefined {
  const scope = session.member.appScope;
  if (scope === null) return undefined;
  return scope.length === 0 ? sql`false` : inArray(appColumn, scope);
}

/** Keeps the apps (or any items with an app slug) the member may reach. */
export function filterToScope<T>(
  session: GuardSession,
  items: readonly T[],
  appOf: (item: T) => string,
): T[] {
  return items.filter((item) => inAppScope(session, appOf(item)));
}

export const NOT_FOUND: Refusal = {
  ok: false,
  status: 404,
  code: "not_found",
  message: GUARD_MESSAGES.notFound,
};

/**
 * For a row fetched by id or address: the row if the member's scope reaches its app,
 * otherwise a 404 refusal, the same answer as for a row that does not exist.
 */
export function inScopeOrNotFound<T>(
  session: GuardSession,
  row: T | null | undefined,
  appOf: (row: T) => string,
): { ok: true; row: T } | Refusal {
  if (!row || !inAppScope(session, appOf(row))) return NOT_FOUND;
  return { ok: true, row };
}
