import { asc, eq, sql } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { invites, members, roles } from "../db/schema";
import { RBAC_MESSAGES } from "./messages";
import { isPermission } from "./permissions";
import { checkGrantPermissions, checkLockedPermissions, type Actor } from "./rules";

export type RoleView = {
  id: string;
  name: string;
  builtInKey: string | null;
  permissions: string[];
  /** null: the role reaches every app. */
  appScope: string[] | null;
  memberCount: number;
};

export type RoleFailure = {
  ok: false;
  status: 400 | 403 | 404 | 409;
  code:
    | "role_above_own"
    | "locked"
    | "owner_fixed"
    | "lockout"
    | "scope_invalid"
    | "name_taken"
    | "name_invalid"
    | "unknown_permission"
    | "not_found"
    | "in_use";
  message: string;
  /** For `in_use`: the people who still hold the role. */
  holders?: string[];
};
export type RoleResult = { ok: true; role: RoleView } | RoleFailure;

/** Who did it, for the activity log. */
export type RoleActor = Actor & {
  email: string;
  name: string;
  ip?: string | null;
  /** The actor's own role, for the self-lockout rule. */
  roleId?: string | null;
};

const MAX_NAME = 40;
const fail = (
  status: RoleFailure["status"],
  code: RoleFailure["code"],
  message: string,
  holders?: string[],
): RoleFailure => ({ ok: false, status, code, message, ...(holders ? { holders } : {}) });

export async function listRoles(db: Db): Promise<RoleView[]> {
  const rows = await db
    .select({
      id: roles.id,
      name: roles.name,
      builtInKey: roles.builtInKey,
      permissions: roles.permissions,
      appScope: roles.appScope,
      memberCount: sql<number>`(select count(*)::int from members m where m.role_id = roles.id)`,
    })
    .from(roles)
    .orderBy(sql`${roles.builtInKey} is null`, asc(roles.createdAt), asc(roles.name));
  return rows;
}

function cleanName(raw: unknown): { name: string } | RoleFailure {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!name) return fail(400, "name_invalid", RBAC_MESSAGES.roleNameEmpty);
  if (name.length > MAX_NAME) return fail(400, "name_invalid", RBAC_MESSAGES.roleNameTooLong);
  return { name };
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** `undefined` keeps the current value; null or an empty list means every app. */
function cleanScope(raw: unknown): { scope: string[] | null } | RoleFailure {
  if (raw === undefined || raw === null) return { scope: null };
  if (!Array.isArray(raw)) return fail(400, "scope_invalid", RBAC_MESSAGES.roleScopeInvalid);
  const list = [...new Set(raw.map((s) => (typeof s === "string" ? s.trim() : "")))];
  if (list.some((s) => !SLUG.test(s))) return fail(400, "scope_invalid", RBAC_MESSAGES.roleScopeInvalid);
  return { scope: list.length === 0 ? null : list };
}

function cleanPermissions(raw: unknown): { permissions: string[] } | RoleFailure {
  const list = Array.isArray(raw) ? raw : [];
  for (const key of list) {
    if (typeof key !== "string" || !isPermission(key)) {
      return fail(400, "unknown_permission", RBAC_MESSAGES.unknownPermission(String(key)));
    }
  }
  return { permissions: [...new Set(list as string[])] };
}

async function nameTaken(db: Db, name: string, exceptId?: string): Promise<boolean> {
  const rows = await db
    .select({ id: roles.id })
    .from(roles)
    .where(sql`lower(${roles.name}) = lower(${name})`);
  return rows.some((r) => r.id !== exceptId);
}

async function view(db: Db, id: string): Promise<RoleView> {
  return (await listRoles(db)).find((r) => r.id === id)!;
}

async function log(
  db: Db,
  actor: RoleActor,
  action: string,
  role: RoleView,
  details: Record<string, unknown>,
) {
  await record(db, {
    action,
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "role",
    targetId: role.id,
    targetLabel: role.name,
    ip: actor.ip ?? null,
    details,
  });
}

export async function createRole(
  db: Db,
  actor: RoleActor,
  input: { name?: unknown; permissions?: unknown; appScope?: unknown },
): Promise<RoleResult> {
  const name = cleanName(input.name);
  if ("ok" in name) return name;
  const perms = cleanPermissions(input.permissions);
  if ("ok" in perms) return perms;
  const scope = cleanScope(input.appScope);
  if ("ok" in scope) return scope;
  const locked = checkLockedPermissions(perms.permissions, []);
  if (!locked.ok) return fail(403, "locked", locked.message);
  const grant = checkGrantPermissions(actor, perms.permissions, []);
  if (!grant.ok) return fail(403, "role_above_own", grant.message);
  if (await nameTaken(db, name.name)) return fail(409, "name_taken", RBAC_MESSAGES.roleNameTaken);
  const [row] = await db
    .insert(roles)
    .values({ name: name.name, permissions: perms.permissions, appScope: scope.scope })
    .returning({ id: roles.id });
  const role = await view(db, row!.id);
  await log(db, actor, "role.created", role, { permissions: role.permissions, apps: role.appScope ?? "all" });
  return { ok: true, role };
}

export async function updateRole(
  db: Db,
  actor: RoleActor,
  id: string,
  input: { name?: unknown; permissions?: unknown; appScope?: unknown },
): Promise<RoleResult> {
  const [current] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select().from(roles).where(eq(roles.id, id)) : [];
  if (!current) return fail(404, "not_found", RBAC_MESSAGES.roleNotFound);
  if (current.builtInKey === "owner") return fail(403, "owner_fixed", RBAC_MESSAGES.ownerFixed);

  let name = current.name;
  if (input.name !== undefined) {
    const cleaned = cleanName(input.name);
    if ("ok" in cleaned) return cleaned;
    name = cleaned.name;
  }
  let permissions = current.permissions;
  if (input.permissions !== undefined) {
    const cleaned = cleanPermissions(input.permissions);
    if ("ok" in cleaned) return cleaned;
    permissions = cleaned.permissions;
    const locked = checkLockedPermissions(permissions, current.permissions);
    if (!locked.ok) return fail(403, "locked", locked.message);
    const grant = checkGrantPermissions(actor, permissions, current.permissions);
    if (!grant.ok) return fail(403, "role_above_own", grant.message);
  }
  let appScope = current.appScope;
  if (input.appScope !== undefined) {
    const cleaned = cleanScope(input.appScope);
    if ("ok" in cleaned) return cleaned;
    appScope = cleaned.scope;
  }
  if (
    actor.roleId === id &&
    current.permissions.includes("workspace.roles") &&
    !permissions.includes("workspace.roles")
  ) {
    return fail(403, "lockout", RBAC_MESSAGES.selfLockout);
  }
  if (name !== current.name && (await nameTaken(db, name, id))) {
    return fail(409, "name_taken", RBAC_MESSAGES.roleNameTaken);
  }
  await db
    .update(roles)
    .set({ name, permissions, appScope, updatedAt: sql`now()` })
    .where(eq(roles.id, id));
  const role = await view(db, id);
  await log(db, actor, "role.updated", role, {
    renamedFrom: name !== current.name ? current.name : undefined,
    added: permissions.filter((p) => !current.permissions.includes(p)),
    removed: current.permissions.filter((p) => !permissions.includes(p)),
    apps: JSON.stringify(appScope) !== JSON.stringify(current.appScope) ? (appScope ?? "all") : undefined,
  });
  return { ok: true, role };
}

export async function deleteRole(db: Db, actor: RoleActor, id: string): Promise<RoleResult> {
  const [current] = /^[0-9a-f-]{36}$/i.test(id) ? await db.select().from(roles).where(eq(roles.id, id)) : [];
  if (!current) return fail(404, "not_found", RBAC_MESSAGES.roleNotFound);
  if (current.builtInKey === "owner") return fail(403, "owner_fixed", RBAC_MESSAGES.ownerFixed);
  const holders = await db
    .select({ name: members.name, email: members.email })
    .from(members)
    .where(eq(members.roleId, id))
    .orderBy(asc(members.name), asc(members.email));
  const pending = await db
    .select({ email: invites.email })
    .from(invites)
    .where(sql`${invites.roleId} = ${id} and ${invites.status} = 'pending'`);
  const names = [...holders.map((m) => m.name || m.email), ...pending.map((i) => `${i.email} (invited)`)];
  if (names.length > 0) return fail(409, "in_use", RBAC_MESSAGES.roleInUse(names), names);
  const role = await view(db, id);
  await db.delete(roles).where(eq(roles.id, id));
  await log(db, actor, "role.deleted", role, { permissions: role.permissions });
  return { ok: true, role };
}
