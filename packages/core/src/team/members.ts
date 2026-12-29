import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { record } from "../activity/record";
import { clock, type AuthDeps } from "../auth/deps";
import { removePassword } from "../auth/passwords";
import { revokeAllSessions } from "../auth/sessions";
import { endAllTools } from "../tools/end-all";
import { members, roles } from "../db/schema";
import { markOwnerLeft } from "../docs/left";
import { RBAC_MESSAGES } from "../rbac/messages";
import { checkMemberChange } from "../rbac/rules";
import { readAccess, scopeWithin, teamFail, type TeamActor, type TeamFailure } from "./invites";
import { TEAM_MESSAGES } from "./messages";

export type MemberView = {
  id: string;
  name: string;
  email: string;
  roleId: string;
  roleKey: string | null;
  roleName: string;
  appScope: string[] | null;
  status: "active" | "suspended" | "removed";
  lastSignInAt: Date | null;
  /** Storage key of the profile picture, or null. */
  image: string | null;
  createdAt: Date;
};
export type MemberResult = { ok: true; member: MemberView } | TeamFailure;

const UUID = /^[0-9a-f-]{36}$/i;

const columns = {
  id: members.id,
  name: members.name,
  email: members.email,
  roleId: roles.id,
  roleKey: roles.builtInKey,
  roleName: roles.name,
  appScope: members.appScope,
  /** People waiting for approval are in registrations.ts, never here. */
  status: sql<MemberView["status"]>`${members.status}`,
  lastSignInAt: members.lastSignInAt,
  image: members.image,
  createdAt: members.createdAt,
};

/** Active and suspended people. Removed people keep their row (names on content and in the log) but are not listed. */
export async function listMembers(deps: Pick<AuthDeps, "db">): Promise<MemberView[]> {
  return deps.db
    .select(columns)
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(inArray(members.status, ["active", "suspended"]))
    .orderBy(asc(sql`lower(coalesce(nullif(${members.name}, ''), ${members.email}))`));
}

async function one(deps: Pick<AuthDeps, "db">, id: string): Promise<MemberView | null> {
  if (!UUID.test(id)) return null;
  const [row] = await deps.db
    .select(columns)
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(members.id, id), ne(members.status, "pending")));
  return row ?? null;
}

async function activeOwnerCount(deps: Pick<AuthDeps, "db">): Promise<number> {
  const [row] = await deps.db
    .select({ n: sql<number>`count(*)::int` })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(sql`${roles.builtInKey} = 'owner' and ${members.status} = 'active'`);
  return row?.n ?? 0;
}

type Change = "suspend" | "restore" | "remove";

async function change(deps: AuthDeps, actor: TeamActor, id: string, kind: Change): Promise<MemberResult> {
  const target = await one(deps, id);
  if (!target) return teamFail(404, "member_not_found", TEAM_MESSAGES.memberNotFound);

  if (kind === "suspend" && target.status === "suspended") {
    return teamFail(409, "already_suspended", TEAM_MESSAGES.alreadySuspended);
  }
  if (kind === "restore" && target.status !== "suspended") {
    return teamFail(
      target.status === "removed" ? 404 : 409,
      "not_suspended",
      target.status === "removed" ? TEAM_MESSAGES.memberNotFound : TEAM_MESSAGES.notSuspended,
    );
  }
  if (target.status === "removed") {
    return teamFail(409, "already_removed", TEAM_MESSAGES.alreadyRemoved);
  }

  // Restoring an Admin or Owner is held to the same rule as suspending one. A suspended Owner is not
  // an active Owner, so the count that protects the last Owner does not apply to a restore.
  if (target.id === actor.memberId && actor.roleKey !== "owner" && kind !== "restore") {
    return teamFail(403, "self", RBAC_MESSAGES.noSelfRemoval);
  }
  // Only an active Owner counts toward "at least one Owner", so a suspended Owner can be removed.
  const owners =
    kind === "restore" || target.status !== "active" ? Number.MAX_SAFE_INTEGER : await activeOwnerCount(deps);
  const rule = checkMemberChange(
    actor,
    { action: kind === "remove" ? "remove" : "suspend", target: { id: target.id, roleKey: target.roleKey } },
    owners,
  );
  if (!rule.ok) return teamFail(403, rule.code, rule.message);

  const status = kind === "restore" ? "active" : kind === "suspend" ? "suspended" : "removed";
  await deps.db
    .update(members)
    .set({ status, updatedAt: clock(deps) })
    .where(eq(members.id, target.id));
  // Signed-in browsers stop working at once, not at their next sign-in.
  const ended = kind === "restore" ? 0 : await revokeAllSessions(deps, target.id);
  // Tools stop at once for a suspended member too, because every call asks for an active one. A removed member's are
  // ended for good, so an invitation later does not bring them back.
  // The same goes for the password.
  if (kind === "remove") {
    await markOwnerLeft(deps.db, target.id, clock(deps));
    await endAllTools(deps.db, target.id, clock(deps));
    await removePassword(deps.db, target.id);
  }
  await record(deps.db, {
    action: `member.${kind === "restore" ? "restored" : kind === "suspend" ? "suspended" : "removed"}`,
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "member",
    targetId: target.id,
    targetLabel: target.name || target.email,
    ip: actor.ip ?? null,
    details: { email: target.email, role: target.roleName, sessionsEnded: ended },
  });
  return { ok: true, member: { ...target, status } };
}

export const suspendMember = (deps: AuthDeps, actor: TeamActor, id: string) =>
  change(deps, actor, id, "suspend");
export const restoreMember = (deps: AuthDeps, actor: TeamActor, id: string) =>
  change(deps, actor, id, "restore");
export const removeMember = (deps: AuthDeps, actor: TeamActor, id: string) =>
  change(deps, actor, id, "remove");

const sameScope = (a: readonly string[] | null, b: readonly string[] | null) =>
  a === b || (a !== null && b !== null && a.length === b.length && a.every((slug) => b.includes(slug)));

/** Gives a person another role or other apps. It applies to their next request; they stay signed in. */
export async function changeAccess(
  deps: AuthDeps,
  actor: TeamActor,
  id: string,
  input: { roleId?: unknown; appScope?: unknown },
): Promise<MemberResult> {
  const access = await readAccess(deps, input);
  if ("ok" in access) return access;
  const { role, scope } = access;

  return deps.db.transaction(async (tx): Promise<MemberResult> => {
    // Holding the active Owners' rows makes two Owners who demote each other take turns.
    const owners = await tx
      .select({ id: members.id })
      .from(members)
      .innerJoin(roles, eq(roles.id, members.roleId))
      .where(and(eq(roles.builtInKey, "owner"), eq(members.status, "active")))
      .for("update", { of: members });
    const target = await one({ db: tx as unknown as AuthDeps["db"] }, id);
    if (!target || target.status === "removed") {
      return teamFail(404, "member_not_found", TEAM_MESSAGES.memberNotFound);
    }
    const subject = { id: target.id, roleKey: target.roleKey };
    const newRole = role.id !== target.roleId;
    const newScope = !sameScope(scope, target.appScope);
    if (!newRole && !newScope) return { ok: true, member: target };

    const activeOwners = target.status === "active" ? owners.length : Number.MAX_SAFE_INTEGER;
    const rule = checkMemberChange(
      actor,
      newRole
        ? {
            action: "change_role",
            target: subject,
            newRole: { key: role.builtInKey, permissions: role.permissions },
          }
        : { action: "change_scope", target: subject },
      activeOwners,
    );
    if (!rule.ok) return teamFail(403, rule.code, rule.message);
    // The old apps count too: someone limited to one app decides nothing about a person's work in another.
    if (!scopeWithin(actor, scope) || !scopeWithin(actor, target.appScope)) {
      return teamFail(403, "scope_above_own", TEAM_MESSAGES.scopeAboveOwn);
    }
    await tx
      .update(members)
      .set({ roleId: role.id, appScope: scope, updatedAt: clock(deps) })
      .where(eq(members.id, target.id));
    await record(tx, {
      action: "member.access_changed",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      targetType: "member",
      targetId: target.id,
      targetLabel: target.name || target.email,
      ip: actor.ip ?? null,
      details: {
        email: target.email,
        ...(newRole ? { roleFrom: target.roleName, roleTo: role.name } : {}),
        ...(newScope ? { appsFrom: target.appScope ?? "all", appsTo: scope ?? "all" } : {}),
      },
    });
    return {
      ok: true,
      member: { ...target, roleId: role.id, roleKey: role.builtInKey, roleName: role.name, appScope: scope },
    };
  });
}

export type MemberActions = { suspend: boolean; restore: boolean; remove: boolean; access: boolean };

/**
 * Which buttons to offer for a person, using the same rules the server applies when the button is pressed.
 * Hiding a button is a convenience only: the routes refuse the rest.
 */
export function allowedActions(actor: TeamActor, target: MemberView, activeOwners: number): MemberActions {
  const none = { suspend: false, restore: false, remove: false, access: false };
  if (target.status === "removed") return none;
  const subject = { id: target.id, roleKey: target.roleKey };
  const ok = (action: "suspend" | "remove", owners: number) =>
    checkMemberChange(actor, { action, target: subject }, owners).ok &&
    !(target.id === actor.memberId && actor.roleKey !== "owner");
  const active = target.status === "active";
  // The last Owner stays Owner, and an Owner works on every app, so nothing about them could be changed.
  const lastOwner = active && target.roleKey === "owner" && activeOwners <= 1;
  return {
    suspend: active && ok("suspend", activeOwners),
    restore: !active && ok("suspend", Number.MAX_SAFE_INTEGER),
    remove: ok("remove", active ? activeOwners : Number.MAX_SAFE_INTEGER),
    access:
      !lastOwner &&
      checkMemberChange(actor, { action: "change_scope", target: subject }, activeOwners).ok &&
      scopeWithin(actor, target.appScope),
  };
}

export async function countActiveOwners(deps: Pick<AuthDeps, "db">): Promise<number> {
  return activeOwnerCount(deps);
}
