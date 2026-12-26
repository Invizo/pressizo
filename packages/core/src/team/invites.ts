import { and, asc, eq, not, sql } from "drizzle-orm";
import { z } from "zod";
import { record } from "../activity/record";
import { clock, type AuthDeps } from "../auth/deps";
import { hmac, randomToken } from "../auth/hash";
import { DAY_MS } from "../auth/policy";
import { unconfirmed } from "../auth/signin";
import { invites, members, roles } from "../db/schema";
import { checkAssignRole } from "../rbac/rules";
import type { RoleActor } from "../rbac/roles";
import { inviteMailText, MAIL_SUBJECT_INVITE, TEAM_MESSAGES } from "./messages";

/** The member doing the thing; `appScope` is the apps they themselves may work on (null: all). */
export type TeamActor = RoleActor & { appScope?: readonly string[] | null };

export const INVITE_TTL_DAYS = 7;
export const INVITE_TTL_MS = INVITE_TTL_DAYS * DAY_MS;

export type InviteState = "pending" | "expired";
export type InviteView = {
  id: string;
  email: string;
  roleId: string;
  roleName: string;
  appScope: string[] | null;
  state: InviteState;
  invitedByName: string | null;
  createdAt: Date;
  expiresAt: Date;
};

export type TeamFailure = {
  ok: false;
  status: 400 | 403 | 404 | 409;
  code: string;
  message: string;
};
export type InviteResult = { ok: true; invite: InviteView; mailed: boolean } | TeamFailure;

export const teamFail = (status: TeamFailure["status"], code: string, message: string): TeamFailure => ({
  ok: false,
  status,
  code,
  message,
});

const emailSchema = z.email();
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const UUID = /^[0-9a-f-]{36}$/i;

export function hashInviteToken(secret: string, token: string): string {
  return hmac(secret, "invite-token", token);
}

export const inviteLink = (deps: Pick<AuthDeps, "appUrl">, token: string): string =>
  `${deps.appUrl.replace(/\/+$/, "")}/invite/${token}`;

function cleanScope(raw: unknown): { scope: string[] | null } | TeamFailure {
  if (raw === undefined || raw === null) return { scope: null };
  if (!Array.isArray(raw)) return teamFail(400, "scope_invalid", TEAM_MESSAGES.scopeInvalid);
  const list = [...new Set(raw.map((s) => (typeof s === "string" ? s.trim() : "")))];
  if (list.some((s) => !SLUG.test(s))) return teamFail(400, "scope_invalid", TEAM_MESSAGES.scopeInvalid);
  return { scope: list.length === 0 ? null : list };
}

/** A scoped inviter can only hand out access inside their own apps. */
export function scopeWithin(actor: TeamActor, wanted: string[] | null): boolean {
  if (!actor.appScope) return true;
  return wanted !== null && wanted.every((s) => actor.appScope!.includes(s));
}

const viewColumns = {
  id: invites.id,
  email: invites.email,
  roleId: invites.roleId,
  roleName: roles.name,
  appScope: invites.appScope,
  invitedByName: members.name,
  invitedByEmail: members.email,
  createdAt: invites.createdAt,
  expiresAt: invites.expiresAt,
};

type ViewRow = {
  id: string;
  email: string;
  roleId: string;
  roleName: string;
  appScope: string[] | null;
  invitedByName: string | null;
  invitedByEmail: string | null;
  createdAt: Date;
  expiresAt: Date;
};

const toView = (row: ViewRow, now: Date): InviteView => ({
  id: row.id,
  email: row.email,
  roleId: row.roleId,
  roleName: row.roleName,
  appScope: row.appScope,
  state: row.expiresAt.getTime() <= now.getTime() ? "expired" : "pending",
  invitedByName: row.invitedByName || row.invitedByEmail,
  createdAt: row.createdAt,
  expiresAt: row.expiresAt,
});

async function viewOf(deps: AuthDeps, id: string): Promise<InviteView> {
  const [row] = await deps.db
    .select(viewColumns)
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.roleId))
    .leftJoin(members, eq(members.id, invites.invitedBy))
    .where(eq(invites.id, id));
  return toView(row!, clock(deps));
}

/** Pending and expired invites, newest first. Revoked and accepted ones are not listed. */
export async function listInvites(deps: AuthDeps): Promise<InviteView[]> {
  const rows = await deps.db
    .select(viewColumns)
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.roleId))
    .leftJoin(members, eq(members.id, invites.invitedBy))
    .where(eq(invites.status, "pending"))
    .orderBy(sql`${invites.createdAt} desc`, asc(invites.email));
  const now = clock(deps);
  return rows.map((r) => toView(r, now));
}

async function sendInvite(
  deps: AuthDeps,
  actor: TeamActor,
  invite: InviteView,
  token: string,
): Promise<boolean> {
  try {
    await deps.mailer.send({
      to: invite.email,
      subject: MAIL_SUBJECT_INVITE,
      text: inviteMailText({
        link: inviteLink(deps, token),
        roleName: invite.roleName,
        appNames: invite.appScope,
        invitedBy: actor.name || actor.email,
        days: INVITE_TTL_DAYS,
      }),
    });
    return true;
  } catch {
    return false;
  }
}

async function log(
  deps: AuthDeps,
  actor: TeamActor,
  action: string,
  invite: InviteView,
  details: Record<string, unknown> = {},
) {
  await record(deps.db, {
    action,
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "invite",
    targetId: invite.id,
    targetLabel: invite.email,
    ip: actor.ip ?? null,
    // Never the token or the link.
    details: { role: invite.roleName, apps: invite.appScope ?? "all", ...details },
  });
}

export async function createInvite(
  deps: AuthDeps,
  actor: TeamActor,
  input: { email?: unknown; roleId?: unknown; appScope?: unknown },
): Promise<InviteResult> {
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!emailSchema.safeParse(email).success) {
    return teamFail(400, "invalid_email", TEAM_MESSAGES.invalidEmail);
  }
  const access = await readAccess(deps, input);
  if ("ok" in access) return access;
  const { role, scope } = access;

  const assign = checkAssignRole(actor, { key: role.builtInKey, permissions: role.permissions });
  if (!assign.ok) return teamFail(403, assign.code, assign.message);
  if (!scopeWithin(actor, scope)) return teamFail(403, "scope_above_own", TEAM_MESSAGES.scopeAboveOwn);

  const [existing] = await deps.db
    .select({ status: members.status })
    .from(members)
    .where(and(eq(members.email, email), not(unconfirmed)));
  if (existing?.status === "pending") return teamFail(409, "waiting", TEAM_MESSAGES.alreadyWaiting);
  if (existing && existing.status !== "removed") {
    return teamFail(409, "already_member", TEAM_MESSAGES.alreadyMember);
  }

  const now = clock(deps);
  const token = randomToken();
  const id = await deps.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"invite:" + email}))`);
    // A newer invite to the same address replaces the older one, so only one link works.
    await tx
      .update(invites)
      .set({ status: "revoked" })
      .where(and(eq(invites.email, email), eq(invites.status, "pending")));
    const [row] = await tx
      .insert(invites)
      .values({
        email,
        roleId: role.id,
        appScope: scope,
        tokenHash: hashInviteToken(deps.secret, token),
        invitedBy: actor.memberId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
      })
      .returning({ id: invites.id });
    return row!.id;
  });
  const invite = await viewOf(deps, id);
  await log(deps, actor, "invite.sent", invite);
  const mailed = await sendInvite(deps, actor, invite, token);
  return { ok: true, invite, mailed };
}

/** The role and apps in a request, for an invite, for letting someone in and for changing a member. */
export async function readAccess(
  deps: Pick<AuthDeps, "db">,
  input: { roleId?: unknown; appScope?: unknown },
): Promise<{ role: typeof roles.$inferSelect; scope: string[] | null } | TeamFailure> {
  const id = typeof input.roleId === "string" && UUID.test(input.roleId) ? input.roleId : null;
  const [role] = id ? await deps.db.select().from(roles).where(eq(roles.id, id)) : [];
  if (!role) return teamFail(400, "role_not_found", TEAM_MESSAGES.roleNotFound);
  const cleaned = cleanScope(input.appScope);
  if ("ok" in cleaned) return cleaned;
  // An Owner limited to some apps could never lift that limit again.
  if (role.builtInKey === "owner" && cleaned.scope) {
    return teamFail(400, "owner_all_apps", TEAM_MESSAGES.ownerAllApps);
  }
  return { role, scope: cleaned.scope };
}

async function pendingInvite(deps: AuthDeps, id: string) {
  const [row] = UUID.test(id) ? await deps.db.select().from(invites).where(eq(invites.id, id)) : [];
  if (!row) return teamFail(404, "invite_not_found", TEAM_MESSAGES.inviteNotFound);
  if (row.status !== "pending") return teamFail(409, "invite_not_pending", TEAM_MESSAGES.inviteNotPending);
  return row;
}

/** Sends a fresh link and starts a new 7 days. The previous link stops working. */
export async function resendInvite(deps: AuthDeps, actor: TeamActor, id: string): Promise<InviteResult> {
  const found = await pendingInvite(deps, id);
  if ("ok" in found) return found;
  const [role] = await deps.db.select().from(roles).where(eq(roles.id, found.roleId));
  const assign = checkAssignRole(actor, { key: role!.builtInKey, permissions: role!.permissions });
  if (!assign.ok) return teamFail(403, assign.code, assign.message);
  if (!scopeWithin(actor, found.appScope)) {
    return teamFail(403, "scope_above_own", TEAM_MESSAGES.scopeAboveOwn);
  }
  const now = clock(deps);
  const token = randomToken();
  const updated = await deps.db
    .update(invites)
    .set({
      tokenHash: hashInviteToken(deps.secret, token),
      expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
      createdAt: now,
      invitedBy: actor.memberId,
    })
    .where(and(eq(invites.id, found.id), eq(invites.status, "pending")))
    .returning({ id: invites.id });
  if (updated.length === 0) return teamFail(409, "invite_not_pending", TEAM_MESSAGES.inviteNotPending);
  const invite = await viewOf(deps, found.id);
  await log(deps, actor, "invite.resent", invite);
  const mailed = await sendInvite(deps, actor, invite, token);
  return { ok: true, invite, mailed };
}

export async function revokeInvite(
  deps: AuthDeps,
  actor: TeamActor,
  id: string,
): Promise<{ ok: true; invite: InviteView } | TeamFailure> {
  const found = await pendingInvite(deps, id);
  if ("ok" in found) return found;
  const [role] = await deps.db.select().from(roles).where(eq(roles.id, found.roleId));
  const assign = checkAssignRole(actor, { key: role!.builtInKey, permissions: role!.permissions });
  if (!assign.ok) return teamFail(403, assign.code, assign.message);
  const invite = await viewOf(deps, found.id);
  await deps.db
    .update(invites)
    .set({ status: "revoked" })
    .where(and(eq(invites.id, found.id), eq(invites.status, "pending")));
  await log(deps, actor, "invite.revoked", invite);
  return { ok: true, invite };
}

export type InviteInspection =
  { state: "valid"; invite: InviteView & { id: string } } | { state: "expired" } | { state: "invalid" };

/** What a link says: usable, expired, or no longer valid (unknown, used, revoked or replaced). */
export async function inspectInvite(deps: AuthDeps, token: string): Promise<InviteInspection> {
  if (!token || token.length > 200) return { state: "invalid" };
  const [row] = await deps.db
    .select({ id: invites.id, status: invites.status, expiresAt: invites.expiresAt })
    .from(invites)
    .where(eq(invites.tokenHash, hashInviteToken(deps.secret, token)));
  if (!row || row.status !== "pending") return { state: "invalid" };
  if (row.expiresAt.getTime() <= clock(deps).getTime()) return { state: "expired" };
  return { state: "valid", invite: await viewOf(deps, row.id) };
}
