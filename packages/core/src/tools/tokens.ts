import { and, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { record } from "../activity/record";
import { hmac, randomToken } from "../auth/hash";
import type { Db } from "../db/client";
import { accessTokens, members, roles } from "../db/schema";
import { checkApps, checkDays, checkName, checkScopes, DAY_MS, type LimitField } from "./limits";
import { cleanScopes, type ToolScope } from "./scopes";

/** Personal access tokens. The token is shown once; the database holds a keyed hash and the last four characters. */

export const TOKEN_PREFIX = "ivz_pat_";

/** Its own purpose, so a session token or a renewal token can never pass as an access token. */
export const hashAccessToken = (secret: string, token: string): string => hmac(secret, "access-token", token);

export type TokenDeps = { db: Db; secret: string; now?: () => Date };
export type ToolActor = { memberId: string; email: string; name: string; ip: string | null };

export type TokenView = {
  id: string;
  name: string;
  lastFour: string;
  scopes: ToolScope[];
  apps: string[] | null;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  ended: boolean;
  member: ToolMemberView;
};

/** Whose token or app it is. `isOwner` because only an Owner may end what belongs to an Owner. */
export type ToolMemberView = { id: string; name: string; email: string; isOwner: boolean };

export type CreateTokenResult =
  | { ok: true; token: string; view: TokenView }
  | { ok: false; status: number; code: string; message: string; field?: LimitField };

const now = (deps: TokenDeps): Date => (deps.now ? deps.now() : new Date());

/**
 * Makes a token for the member themselves. The caller has checked that they may connect tools and that no role
 * preview is running. `appScope` is what the member reaches; the token can only be narrower.
 */
export async function createAccessToken(
  deps: TokenDeps,
  actor: ToolActor & { appScope: string[] | null },
  input: { name?: unknown; scopes?: unknown; days?: unknown; apps?: unknown },
): Promise<CreateTokenResult> {
  const name = checkName(input.name, "token");
  if (!name.ok) return name;
  const scopes = checkScopes(input.scopes, "token");
  if (!scopes.ok) return scopes;
  const days = checkDays(input.days);
  if (!days.ok) return days;
  const limit = await checkApps(deps.db, input.apps, actor.appScope);
  if (!limit.ok) return limit;
  const at = now(deps);
  const token = `${TOKEN_PREFIX}${randomToken(32)}`;
  const expiresAt = new Date(at.getTime() + days.value * DAY_MS);
  const row = await deps.db.transaction(async (tx) => {
    const [made] = await tx
      .insert(accessTokens)
      .values({
        memberId: actor.memberId,
        name: name.value,
        tokenHash: hashAccessToken(deps.secret, token),
        lastFour: token.slice(-4),
        scopes: scopes.value,
        apps: limit.value,
        expiresAt,
        createdAt: at,
      })
      .returning();
    await record(tx, {
      action: "tools.token_created",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      targetType: "access_token",
      targetId: made!.id,
      targetLabel: name.value,
      details: { scopes: scopes.value, apps: limit.value, endsAt: expiresAt.toISOString() },
    });
    return made!;
  });
  return {
    ok: true,
    token,
    view: view(row, { id: actor.memberId, name: actor.name, email: actor.email, isOwner: false }, at),
  };
}

function view(row: typeof accessTokens.$inferSelect, member: ToolMemberView, at: Date): TokenView {
  return {
    id: row.id,
    name: row.name,
    lastFour: row.lastFour,
    scopes: cleanScopes(row.scopes),
    apps: row.apps,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    ended: row.expiresAt.getTime() <= at.getTime(),
    member,
  };
}

/** Tokens that were not revoked, newest first: one member's, or everyone's for a manager (`memberId` null). */
export async function listAccessTokens(deps: TokenDeps, memberId: string | null): Promise<TokenView[]> {
  const rows = await deps.db
    .select({
      token: accessTokens,
      member: { id: members.id, name: members.name, email: members.email },
      roleKey: roles.builtInKey,
    })
    .from(accessTokens)
    .innerJoin(members, eq(members.id, accessTokens.memberId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(isNull(accessTokens.revokedAt), memberId ? eq(accessTokens.memberId, memberId) : undefined))
    .orderBy(desc(accessTokens.createdAt), accessTokens.id);
  const at = now(deps);
  return rows.map((r) => view(r.token, { ...r.member, isOwner: r.roleKey === "owner" }, at));
}

export type EndResult = { ok: true } | { ok: false; status: 404; code: "not_found"; message: string };

/** Whose tools someone may end: always their own, everyone's as a manager, but an Owner's only as an Owner. */
export type EndReach = { everyone: boolean; exceptOwners?: boolean };

/** The members a reach covers, as a condition on a table's member column. */
export const reaches = (db: Pick<Db, "select">, column: PgColumn, me: string, reach: EndReach) => {
  if (!reach.everyone) return eq(column, me);
  if (!reach.exceptOwners) return undefined;
  const notOwners = db
    .select({ id: members.id })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(or(isNull(roles.builtInKey), ne(roles.builtInKey, "owner")));
  return or(eq(column, me), inArray(column, notOwners));
};

/** Ends a token at once. */
export async function revokeAccessToken(
  deps: TokenDeps,
  actor: ToolActor,
  id: string,
  reach: EndReach,
): Promise<EndResult> {
  const gone = { ok: false, status: 404, code: "not_found", message: "That token was not found." } as const;
  if (!UUID.test(id)) return gone;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(accessTokens)
      .set({ revokedAt: now(deps) })
      .where(
        and(
          eq(accessTokens.id, id),
          isNull(accessTokens.revokedAt),
          reaches(tx, accessTokens.memberId, actor.memberId, reach),
        ),
      )
      .returning();
    if (!row) return gone;
    await record(tx, {
      action: "tools.token_revoked",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      targetType: "access_token",
      targetId: row.id,
      targetLabel: row.name,
      details: row.memberId === actor.memberId ? {} : { ofMember: row.memberId },
    });
    return { ok: true } as const;
  });
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
