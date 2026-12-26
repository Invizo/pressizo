import { effectivePermissions, inAppScope, type GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";

export const PLAN_KINDS = ["blog", "social", "both"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

/** Either of these opens the content plan. What each one reaches is `mayPlan`. */
export const PLAN_PERMISSIONS = ["social.draft", "blog.write"] as const satisfies readonly Permission[];

/**
 * Who works on which ideas and writing skills: members who draft social posts plan everything, members who only
 * write blog posts plan what is for the blog (or for both).
 */
export function mayPlan(permissions: readonly string[], kind: PlanKind): boolean {
  return permissions.includes("social.draft") || (kind !== "social" && permissions.includes("blog.write"));
}

export const planKinds = (session: GuardSession): PlanKind[] =>
  PLAN_KINDS.filter((k) => mayPlan(effectivePermissions(session), k));

/** Whether the member may see and change a row of this kind and app. A row without an app is for everyone. */
export const planReaches = (
  session: GuardSession,
  row: { kind: PlanKind; appSlug: string | null },
): boolean =>
  mayPlan(effectivePermissions(session), row.kind) &&
  (row.appSlug === null || inAppScope(session, row.appSlug));

export const asPlanKind = (value: unknown): PlanKind | undefined => PLAN_KINDS.find((k) => k === value);
