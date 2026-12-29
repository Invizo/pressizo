import { inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { projects } from "../db/schema";
import { effectivePermissions, inAppScope, type GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";

/** Opens projects and changes the tasks in them. */
export const TASK_PERMISSION = "marketing.tasks" satisfies Permission;
/** Creates, renames and archives projects and changes their states. */
export const PROJECT_PERMISSION = "marketing.manage" satisfies Permission;

export const mayWorkOnTasks = (session: GuardSession) =>
  effectivePermissions(session).includes(TASK_PERMISSION);
export const mayManageProjects = (session: GuardSession) =>
  mayWorkOnTasks(session) && effectivePermissions(session).includes(PROJECT_PERMISSION);

/**
 * The condition of every query that reads projects or tasks for somebody: projects of their apps, and those of none.
 * What it leaves out is answered like something that does not exist. work/access.test.ts fails when a query goes
 * around it.
 */
export const myProjects = ({ member }: Pick<GuardSession, "member">): SQL =>
  member.appScope === null
    ? sql`true`
    : member.appScope.length === 0
      ? isNull(projects.appSlug)
      : or(isNull(projects.appSlug), inArray(projects.appSlug, member.appScope))!;

/**
 * Whether a member who manages projects may change this one. One without an app belongs to other teams too, so a member
 * limited to some apps changes only what they made, as with files (media/service.ts, changeRefusal).
 */
export const mayChangeProject = (
  { member }: Pick<GuardSession, "member">,
  project: { appSlug: string | null; createdBy: string | null },
) => project.appSlug !== null || member.appScope === null || project.createdBy === member.id;

export const projectReaches = (session: GuardSession, appSlug: string | null) =>
  appSlug === null || inAppScope(session, appSlug);
