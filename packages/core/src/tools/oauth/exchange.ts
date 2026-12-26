import { and, eq, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import { record } from "../../activity/record";
import { randomToken, safeEqual } from "../../auth/hash";
import type { Db } from "../../db/client";
import {
  members,
  oauthClients,
  oauthCodes,
  oauthGrants,
  oauthTokens,
  roles,
  toolConnections,
} from "../../db/schema";
import { mayConnectTools, readToolSettings, whyNoTools } from "../access";
import { connectionByCode, connectionIsLive, isSelfMade, type ConnectionRow } from "../connections";
import {
  ACCESS_PREFIX,
  endGrantRow,
  hashAppToken,
  RENEWAL_PREFIX,
  siteOf,
  UNUSED_DAYS,
  unusedSince,
  type EndReason,
} from "../grants";
import { cleanScopes, isToolScope, type ToolScope } from "../scopes";
import { codeOfResource, resourceOf } from "./addresses";
import { hashOAuthCode } from "./authorize";
import { at, type OAuthDeps } from "./clients";

/**
 * The second half of the flow: a code becomes access, access renews itself, and a tool gives its access back. Every
 * step claims its row with one UPDATE, so of two calls at the same moment only one can win.
 */

export const ACCESS_SECONDS = 3600;

export type OAuthFailure = {
  ok: false;
  status: 400 | 403;
  error:
    | "invalid_request"
    | "invalid_grant"
    | "invalid_scope"
    | "invalid_target"
    | "unsupported_grant_type"
    | "access_denied";
  message: string;
};
export type TokenAnswer = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};
export type TokenResult = { ok: true; answer: TokenAnswer } | OAuthFailure;

const refuse = (error: OAuthFailure["error"], message: string): OAuthFailure => ({
  ok: false,
  status: error === "access_denied" ? 403 : 400,
  error,
  message,
});
const badGrant = () =>
  refuse("invalid_grant", "This is not valid any more. Connect again through the sign-in page.");

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const challengeOf = (verifier: string): string => createHash("sha256").update(verifier).digest("base64url");

/** The member a grant or code belongs to, with what decides whether they may connect tools. */
async function memberOf(db: Pick<Db, "select">, memberId: string) {
  const [row] = await db
    .select({
      id: members.id,
      email: members.email,
      name: members.name,
      status: members.status,
      role: { id: roles.id, key: roles.builtInKey, name: roles.name, permissions: roles.permissions },
    })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.id, memberId));
  return row ?? null;
}

/** Tools off, or not for this member: said before anything is used up, so it works again when that changes. */
async function notAllowed(
  db: Pick<Db, "select">,
  memberId: string | null,
  connection: ConnectionRow | null,
): Promise<OAuthFailure | null> {
  const settings = await readToolSettings(db);
  const denied = () => refuse("access_denied", whyNoTools(settings).message);
  if (settings.access === "off") return denied();
  // Somebody else made this one for the member, so the setting for making one's own says nothing about it.
  if (connection && !isSelfMade(connection)) return null;
  const member = memberId ? await memberOf(db, memberId) : null;
  return member && !mayConnectTools(settings, { member, role: member.role }) ? denied() : null;
}

const wrongTarget = (deps: OAuthDeps, resource = resourceOf(deps.appUrl)) =>
  refuse("invalid_target", `Access is given only for ${resource}.`);

async function issue(tx: Tx, deps: OAuthDeps, grantId: string, scopes: ToolScope[]): Promise<TokenAnswer> {
  const now = at(deps);
  const access = `${ACCESS_PREFIX}${randomToken(32)}`;
  const renewal = `${RENEWAL_PREFIX}${randomToken(32)}`;
  await tx.insert(oauthTokens).values([
    {
      tokenHash: hashAppToken(deps.secret, "access", access),
      grantId,
      kind: "access",
      expiresAt: new Date(now.getTime() + ACCESS_SECONDS * 1000),
      createdAt: now,
    },
    {
      tokenHash: hashAppToken(deps.secret, "renewal", renewal),
      grantId,
      kind: "renewal",
      expiresAt: new Date(now.getTime() + UNUSED_DAYS * 86_400_000),
      createdAt: now,
    },
  ]);
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    refresh_token: renewal,
    scope: scopes.join(" "),
  };
}

/** Ends a connection for a reason that no member chose, and says so in the log under the member's name. */
async function endForSafety(tx: Tx, deps: OAuthDeps, grantId: string, reason: EndReason, ip: string | null) {
  const row = await endGrantRow(tx, grantId, reason, at(deps));
  if (!row) return;
  const member = await memberOf(tx, row.memberId);
  await record(tx, {
    action: "tools.app_ended",
    memberId: row.memberId,
    actorEmail: member?.email ?? null,
    actorName: member?.name ?? null,
    ip,
    targetType: "connected_app",
    targetId: row.id,
    targetLabel: row.clientName,
    details: { reason },
  });
}

export type ExchangeInput = {
  code: string;
  clientId: string;
  redirectUri: string;
  verifier: string;
  resource: string | null;
  ip: string | null;
};

/** A code becomes access. A code presented again ends the access its first use gave. */
export async function exchangeCode(deps: OAuthDeps, input: ExchangeInput): Promise<TokenResult> {
  if (!VERIFIER.test(input.verifier))
    return refuse("invalid_request", "The code_verifier is missing or wrong.");
  if (input.resource !== null && codeOfResource(deps.appUrl, input.resource) === undefined)
    return wrongTarget(deps);
  const codeHash = hashOAuthCode(deps.secret, input.code);
  const [known] = await deps.db
    .select({ memberId: oauthCodes.memberId, resource: oauthCodes.resource })
    .from(oauthCodes)
    .where(eq(oauthCodes.codeHash, codeHash));
  const connectionCode = known ? codeOfResource(deps.appUrl, known.resource) : null;
  const connection = connectionCode ? await connectionByCode(deps.db, connectionCode, at(deps)) : null;
  const denied = await notAllowed(deps.db, known?.memberId ?? null, connection);
  if (denied) return denied;
  if (!known) return badGrant();
  return deps.db.transaction(async (tx): Promise<TokenResult> => {
    const now = at(deps);
    const [code] = await tx
      .update(oauthCodes)
      .set({ usedAt: now })
      .where(and(eq(oauthCodes.codeHash, codeHash), isNull(oauthCodes.usedAt)))
      .returning();
    if (!code) {
      // Someone else held this code too. Which of the two is the tool cannot be told, so neither keeps access.
      const [used] = await tx
        .select({ grantId: oauthCodes.grantId })
        .from(oauthCodes)
        .where(eq(oauthCodes.codeHash, codeHash));
      if (used?.grantId) await endForSafety(tx, deps, used.grantId, "code_reused", input.ip);
      return badGrant();
    }
    // From here on the code is used up, whether or not the rest fits.
    if (
      code.expiresAt <= now ||
      code.clientId !== input.clientId ||
      code.redirectUri !== input.redirectUri ||
      connectionCode === undefined ||
      (input.resource !== null && code.resource !== input.resource) ||
      !safeEqual(challengeOf(input.verifier), code.codeChallenge)
    )
      return badGrant();
    const member = await memberOf(tx, code.memberId);
    if (!member || member.status !== "active") return badGrant();
    // Locked, so an end that comes at the same moment is either seen here or finds this access and ends it too.
    const [live] = connection
      ? await tx
          .select()
          .from(toolConnections)
          .where(and(eq(toolConnections.id, connection.id), connectionIsLive(now)))
          .for("update")
      : [];
    if (connectionCode && live?.memberId !== member.id) return badGrant();
    const [client] = await tx.select().from(oauthClients).where(eq(oauthClients.clientId, code.clientId));
    if (!client) return badGrant();
    const scopes = cleanScopes(code.scopes);
    const [grant] = await tx
      .insert(oauthGrants)
      .values({
        clientId: client.clientId,
        memberId: member.id,
        connectionId: live?.id ?? null,
        clientName: client.name,
        scopes,
        createdAt: now,
      })
      .returning();
    await tx.update(oauthCodes).set({ grantId: grant!.id }).where(eq(oauthCodes.codeHash, codeHash));
    await record(tx, {
      action: "tools.app_connected",
      memberId: member.id,
      actorEmail: member.email,
      actorName: member.name,
      ip: input.ip,
      targetType: "connected_app",
      targetId: grant!.id,
      targetLabel: client.name,
      details: { scopes, site: siteOf(client), ...(live ? { connection: live.name } : {}) },
    });
    return { ok: true, answer: await issue(tx, deps, grant!.id, scopes) };
  });
}

export type RenewInput = {
  token: string;
  clientId: string;
  scope: string | null;
  resource: string | null;
  ip: string | null;
};

/** New access for a renewal token, which is replaced. A replaced token that comes back ends the connection. */
export async function renewAccess(deps: OAuthDeps, input: RenewInput): Promise<TokenResult> {
  if (input.resource !== null && codeOfResource(deps.appUrl, input.resource) === undefined)
    return wrongTarget(deps);
  const tokenHash = hashAppToken(deps.secret, "renewal", input.token);
  const byHash = and(eq(oauthTokens.tokenHash, tokenHash), eq(oauthTokens.kind, "renewal"));
  const [found] = await deps.db
    .select({ token: oauthTokens, grant: oauthGrants, connection: toolConnections })
    .from(oauthTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
    .leftJoin(toolConnections, eq(toolConnections.id, oauthGrants.connectionId))
    .where(byHash);
  const denied = await notAllowed(deps.db, found?.grant.memberId ?? null, found?.connection ?? null);
  if (denied) return denied;
  if (!found || found.grant.clientId !== input.clientId) return badGrant();
  const resource = resourceOf(deps.appUrl, found.connection?.code ?? null);
  if (input.resource !== null && input.resource !== resource) return wrongTarget(deps, resource);
  const { grant } = found;
  const scopes = cleanScopes(grant.scopes);
  const wanted = input.scope?.trim().split(/ +/).filter(Boolean) ?? [];
  if (!wanted.every((scope) => isToolScope(scope) && scopes.includes(scope)))
    return refuse("invalid_scope", "More than the member allowed. Ask them through the sign-in page.");
  return deps.db.transaction(async (tx): Promise<TokenResult> => {
    const now = at(deps);
    const [claimed] = await tx
      .update(oauthTokens)
      .set({ usedAt: now })
      .where(and(byHash, isNull(oauthTokens.usedAt)))
      .returning();
    if (!claimed) {
      await endForSafety(tx, deps, grant.id, "renewal_reused", input.ip);
      return badGrant();
    }
    // Locked, so an end that comes at the same moment is either seen here or finds this access and ends it too.
    const [live] = await tx.select().from(oauthGrants).where(eq(oauthGrants.id, grant.id)).for("update");
    const lastSeen = live?.lastUsedAt ?? live?.createdAt;
    if (!live || live.endedAt || lastSeen! <= unusedSince(now) || claimed.expiresAt <= now) return badGrant();
    // A paused connection renews: its tools keep their sign-in, and only their calls are refused meanwhile.
    const ends = found.connection?.expiresAt;
    if (found.connection?.endedAt || (ends && ends <= now)) return badGrant();
    const member = await memberOf(tx, live.memberId);
    if (!member || member.status !== "active") return badGrant();
    return { ok: true, answer: await issue(tx, deps, live.id, scopes) };
  });
}

/**
 * RFC 7009: a tool gives its access back. Either token ends the whole connection, which is what a person means by
 * signing a tool out. An unknown token is not an error.
 */
export async function giveBack(
  deps: OAuthDeps,
  input: { token: string; clientId: string | null; ip: string | null },
): Promise<void> {
  await deps.db.transaction(async (tx) => {
    for (const kind of ["renewal", "access"] as const) {
      const [found] = await tx
        .select({ grantId: oauthTokens.grantId, clientId: oauthGrants.clientId })
        .from(oauthTokens)
        .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
        .where(
          and(
            eq(oauthTokens.tokenHash, hashAppToken(deps.secret, kind, input.token)),
            eq(oauthTokens.kind, kind),
          ),
        );
      if (!found) continue;
      if (input.clientId !== null && found.clientId !== input.clientId) return;
      const row = await endGrantRow(tx, found.grantId, "tool", at(deps));
      if (!row) return;
      const member = await memberOf(tx, row.memberId);
      await record(tx, {
        action: "tools.app_ended",
        memberId: row.memberId,
        actorEmail: member?.email ?? null,
        actorName: member?.name ?? null,
        ip: input.ip,
        targetType: "connected_app",
        targetId: row.id,
        targetLabel: row.clientName,
        details: { reason: "given_back" },
      });
      return;
    }
  });
}
