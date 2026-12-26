import type { Db } from "../db/client";
import { knownApps } from "../apps/lock";
import { cleanScopes, type ToolScope } from "./scopes";

/** What an access token and a connection have in common: a name, scopes, some apps and an end date. */

export const MAX_TOOL_DAYS = 365;
export const DAY_MS = 86_400_000;
const MAX_NAME = 60;

export type LimitField = "name" | "scopes" | "days" | "apps";
export type LimitProblem = {
  ok: false;
  status: 400;
  code: "invalid_input";
  message: string;
  field: LimitField;
};
type Checked<T> = { ok: true; value: T } | LimitProblem;

const refuse = (field: LimitField, message: string): LimitProblem => ({
  ok: false,
  status: 400,
  code: "invalid_input",
  message,
  field,
});

export function checkName(value: unknown, what: string): Checked<string> {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!name) return refuse("name", `Give the ${what} a name.`);
  return name.length <= MAX_NAME
    ? { ok: true, value: name }
    : refuse("name", `A ${what} name can have at most ${MAX_NAME} characters.`);
}

export function checkScopes(value: unknown, what: string): Checked<ToolScope[]> {
  const scopes = cleanScopes(Array.isArray(value) ? value : []);
  return scopes.length > 0
    ? { ok: true, value: scopes }
    : refuse("scopes", `Choose at least one thing the ${what} may do.`);
}

export function checkDays(value: unknown): Checked<number> {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_TOOL_DAYS
    ? { ok: true, value }
    : refuse("days", "Choose an end date within the next year.");
}

/** null means every app the member reaches. `reach` is what the person who decides can reach themselves. */
export async function checkApps(
  db: Pick<Db, "select">,
  value: unknown,
  reach: string[] | null,
): Promise<Checked<string[] | null>> {
  if (value === null || value === undefined) return { ok: true, value: null };
  const wanted = Array.isArray(value)
    ? [...new Set(value.filter((x): x is string => typeof x === "string"))]
    : [];
  const known = new Set(await knownApps(db, wanted));
  const reachable = wanted.filter((slug) => known.has(slug) && (reach === null || reach.includes(slug)));
  return wanted.length > 0 && reachable.length === wanted.length
    ? { ok: true, value: reachable }
    : refuse("apps", "Choose at least one of your apps, or all of them.");
}
