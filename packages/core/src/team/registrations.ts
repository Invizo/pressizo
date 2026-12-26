import { and, asc, eq } from "drizzle-orm";
import { record } from "../activity/record";
import { clock, type AuthDeps } from "../auth/deps";
import { approvedText, MAIL_SUBJECT_APPROVED } from "../auth/messages";
import { removePassword } from "../auth/passwords";
import { mailQuietly } from "../auth/signin";
import { invites, members } from "../db/schema";
import { checkAssignRole } from "../rbac/rules";
import { readAccess, scopeWithin, teamFail, type TeamActor, type TeamFailure } from "./invites";
import { TEAM_MESSAGES } from "./messages";

/** People who registered and confirmed their address. They have no role and no session until someone lets them in. */
export type RegistrationView = { id: string; name: string; email: string; createdAt: Date };
export type RegistrationResult = { ok: true; settled: Promise<void> } | TeamFailure;

const UUID = /^[0-9a-f-]{36}$/i;
const waiting = and(eq(members.status, "pending"), eq(members.emailVerified, true));

export async function listRegistrations(deps: Pick<AuthDeps, "db">): Promise<RegistrationView[]> {
  return deps.db
    .select({ id: members.id, name: members.name, email: members.email, createdAt: members.createdAt })
    .from(members)
    .where(waiting)
    .orderBy(asc(members.createdAt));
}

const notWaiting = () => teamFail(409, "not_waiting", TEAM_MESSAGES.notWaiting);
const by = (actor: TeamActor, person: { id: string; name: string; email: string }) => ({
  memberId: actor.memberId,
  actorEmail: actor.email,
  actorName: actor.name,
  targetType: "member",
  targetId: person.id,
  targetLabel: person.name || person.email,
  ip: actor.ip ?? null,
});

/** Lets someone in with a role and apps, under the same rules as inviting them. */
export async function approveRegistration(
  deps: AuthDeps,
  actor: TeamActor,
  id: string,
  input: { roleId?: unknown; appScope?: unknown },
): Promise<RegistrationResult> {
  if (!UUID.test(id)) return notWaiting();
  const access = await readAccess(deps, input);
  if ("ok" in access) return access;
  const { role, scope } = access;
  const assign = checkAssignRole(actor, { key: role.builtInKey, permissions: role.permissions });
  if (!assign.ok) return teamFail(403, assign.code, assign.message);
  if (!scopeWithin(actor, scope)) return teamFail(403, "scope_above_own", TEAM_MESSAGES.scopeAboveOwn);

  const person = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(members)
      .set({ status: "active", roleId: role.id, appScope: scope, updatedAt: clock(deps) })
      .where(and(eq(members.id, id), waiting))
      .returning({ id: members.id, name: members.name, email: members.email });
    if (!row) return null;
    // An invite that is still open would otherwise change this role later.
    await tx
      .update(invites)
      .set({ status: "revoked" })
      .where(and(eq(invites.email, row.email), eq(invites.status, "pending")));
    await record(tx, {
      action: "member.approved",
      ...by(actor, row),
      details: { email: row.email, role: role.name, apps: scope ?? "all" },
    });
    return row;
  });
  if (!person) return notWaiting();
  return {
    ok: true,
    settled: mailQuietly(deps, {
      to: person.email,
      subject: MAIL_SUBJECT_APPROVED,
      text: approvedText(role.name, deps.appUrl),
    }),
  };
}

/** Keeps someone out. Registering again does not put them back on the list; an invite does. */
export async function declineRegistration(
  deps: AuthDeps,
  actor: TeamActor,
  id: string,
): Promise<RegistrationResult> {
  if (!UUID.test(id)) return notWaiting();
  const declined = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(members)
      .set({ status: "removed", updatedAt: clock(deps) })
      .where(and(eq(members.id, id), waiting))
      .returning({ id: members.id, name: members.name, email: members.email });
    if (!row) return false;
    await removePassword(tx, row.id);
    await record(tx, { action: "member.declined", ...by(actor, row), details: { email: row.email } });
    return true;
  });
  return declined ? { ok: true, settled: Promise.resolve() } : notWaiting();
}
