import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { members, roles, sessions } from "../db/schema";
import { effectiveScope } from "../rbac/scope";
import { record } from "../activity/record";
import { authFor } from "./better-auth";
import { clock, type AuthDeps } from "./deps";
import { hashSessionToken } from "./hash";
import { IDLE_SESSION_MS, TOUCH_INTERVAL_MS } from "./policy";

export type SessionRow = typeof sessions.$inferSelect;

export type ResolvedSession = {
  session: SessionRow;
  member: {
    id: string;
    email: string;
    name: string;
    status: string;
    theme: string | null;
    /** Storage key of the profile picture, or null. */
    image: string | null;
    /** null means every app. */
    appScope: string[] | null;
  };
  /** The member's own role. */
  role: { id: string; key: string | null; name: string; permissions: string[] };
  /** The role being previewed (read-only), or null. Only honoured while the member still holds "manage roles". */
  preview: { id: string; key: string | null; name: string; permissions: string[] } | null;
};

/** Better Auth makes the session and refuses anyone who is not an active member. */
export async function createSession(
  deps: AuthDeps,
  input: { memberId: string; ip?: string | null; userAgent?: string | null },
): Promise<{ token: string; session: SessionRow }> {
  const { internalAdapter } = await authFor(deps).$context;
  const { token } = await internalAdapter.createSession(input.memberId, false, {
    ipAddress: input.ip ?? null,
    userAgent: input.userAgent ?? null,
  });
  return { token, session: await sessionOf(deps, token) };
}

/** The stored row of a session that was just made. */
export async function sessionOf(deps: AuthDeps, token: string): Promise<SessionRow> {
  const [session] = await deps.db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, hashSessionToken(deps.secret, token)));
  return session!;
}

/**
 * The guard-ready lookup: cookie value in, signed-in member with their role out, or null.
 * Null covers every way a session can be dead: unknown, revoked, past 30 days, idle for
 * more than 7 days, or the member is no longer active. authorize() (task 6.1) builds on this.
 * `touch: false` is for requests a page makes by itself: they do not restart the idle time.
 */
export async function lookupSession(
  deps: AuthDeps,
  token: string | null | undefined,
  options: { touch?: boolean } = {},
): Promise<ResolvedSession | null> {
  if (!token || token.length > 200) return null;
  const now = clock(deps);
  const [row] = await deps.db
    .select({ session: sessions, member: members, role: roles })
    .from(sessions)
    .innerJoin(members, eq(members.id, sessions.memberId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(sessions.tokenHash, hashSessionToken(deps.secret, token)));
  if (!row) return null;
  const { session, member, role } = row;
  if (session.revokedAt) return null;
  if (member.status !== "active") return null;
  if (session.expiresAt.getTime() <= now.getTime()) return null;
  if (now.getTime() - session.lastUsedAt.getTime() > IDLE_SESSION_MS) return null;

  if (options.touch !== false && now.getTime() - session.lastUsedAt.getTime() >= TOUCH_INTERVAL_MS) {
    await deps.db.update(sessions).set({ lastUsedAt: now }).where(eq(sessions.id, session.id));
  }
  let preview: ResolvedSession["preview"] = null;
  let previewScope: string[] | null = null;
  if (session.previewRoleId && role.permissions.includes("workspace.roles")) {
    const [previewed] = await deps.db.select().from(roles).where(eq(roles.id, session.previewRoleId));
    if (previewed) {
      preview = {
        id: previewed.id,
        key: previewed.builtInKey,
        name: previewed.name,
        permissions: previewed.permissions,
      };
      previewScope = previewed.appScope;
    }
  }
  return {
    session,
    member: {
      id: member.id,
      email: member.email,
      name: member.name,
      status: member.status,
      theme: member.theme,
      image: member.image,
      // Apps allowed by the member and by their role (and by the previewed role, while previewing).
      appScope: effectiveScope(member.appScope, role.appScope, previewScope),
    },
    role: { id: role.id, key: role.builtInKey, name: role.name, permissions: role.permissions },
    preview,
  };
}

export async function revokeSession(deps: AuthDeps, sessionId: string): Promise<void> {
  await deps.db
    .update(sessions)
    .set({ revokedAt: clock(deps) })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

/** Ends every session of a member at once (suspension, removal, "sign out everywhere"). */
export async function revokeAllSessions(
  deps: AuthDeps,
  memberId: string,
  exceptSessionId?: string,
): Promise<number> {
  const rows = await deps.db
    .update(sessions)
    .set({ revokedAt: clock(deps) })
    .where(
      and(
        eq(sessions.memberId, memberId),
        isNull(sessions.revokedAt),
        exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined,
      ),
    )
    .returning({ id: sessions.id });
  return rows.length;
}

/** The member's sessions that still work, newest use first. */
export async function listActiveSessions(deps: AuthDeps, memberId: string): Promise<SessionRow[]> {
  const now = clock(deps);
  return deps.db
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.memberId, memberId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        gt(sessions.lastUsedAt, new Date(now.getTime() - IDLE_SESSION_MS)),
      ),
    )
    .orderBy(desc(sessions.lastUsedAt));
}

/** Housekeeping: removes sessions that can never work again. */
export async function purgeDeadSessions(deps: AuthDeps): Promise<void> {
  const now = clock(deps);
  await deps.db
    .delete(sessions)
    .where(
      sql`${sessions.revokedAt} is not null or ${sessions.expiresAt} <= ${now} or ${sessions.lastUsedAt} < ${new Date(now.getTime() - IDLE_SESSION_MS)}`,
    );
}

/** Ends the caller's own session and records it. */
export async function signOutSession(
  deps: AuthDeps,
  resolved: ResolvedSession,
  ip: string | null,
): Promise<void> {
  await revokeSession(deps, resolved.session.id);
  await record(deps.db, {
    action: "signin.signed_out",
    memberId: resolved.member.id,
    actorEmail: resolved.member.email,
    actorName: resolved.member.name,
    targetType: "session",
    targetId: resolved.session.id,
    ip,
  });
}
