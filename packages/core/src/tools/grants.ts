import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { record } from "../activity/record";
import { hmac } from "../auth/hash";
import type { Db } from "../db/client";
import { members, oauthClients, oauthGrants, oauthTokens, roles } from "../db/schema";
import { cleanScopes, type ToolScope } from "./scopes";
import {
  reaches,
  UUID,
  type EndReach,
  type EndResult,
  type TokenDeps,
  type ToolActor,
  type ToolMemberView,
} from "./tokens";

/** Connected apps: what a member allowed on the consent page. Codes and tokens live in tools/oauth. */

export const ACCESS_PREFIX = "ivz_at_";
export const RENEWAL_PREFIX = "ivz_rt_";
/** Access that was not used for this long ends by itself. */
export const UNUSED_DAYS = 30;
const DAY_MS = 86_400_000;

export const hashAppToken = (secret: string, kind: "access" | "renewal", token: string): string =>
  hmac(secret, `oauth-${kind}-token`, token);

export type GrantView = {
  id: string;
  clientName: string;
  /** Where the app says it comes from: its website, or the site of its metadata address. */
  site: string | null;
  scopes: ToolScope[];
  createdAt: Date;
  lastUsedAt: Date | null;
  member: ToolMemberView;
};

export function siteOf(client: { clientId: string; kind: string; website: string | null }): string | null {
  for (const address of [client.kind === "metadata" ? client.clientId : null, client.website]) {
    if (!address) continue;
    try {
      return new URL(address).host;
    } catch {
      // Not an address: try the next one.
    }
  }
  return null;
}

/** When unused access ends: counted from the last use, or from the day it was allowed. */
export const unusedSince = (now: Date): Date => new Date(now.getTime() - UNUSED_DAYS * DAY_MS);

export const grantIsLive = (now: Date) =>
  and(
    isNull(oauthGrants.endedAt),
    or(
      gt(oauthGrants.lastUsedAt, unusedSince(now)),
      and(isNull(oauthGrants.lastUsedAt), gt(oauthGrants.createdAt, unusedSince(now))),
    ),
  );

/**
 * Apps that connected without a code and still have access, newest first: one member's, or everyone's for a manager
 * (`memberId` null). Apps that use a connection are listed with it (connections.ts).
 */
export async function listGrants(deps: TokenDeps, memberId: string | null): Promise<GrantView[]> {
  const at = deps.now ? deps.now() : new Date();
  const rows = await deps.db
    .select({
      grant: oauthGrants,
      client: oauthClients,
      member: { id: members.id, name: members.name, email: members.email },
      roleKey: roles.builtInKey,
    })
    .from(oauthGrants)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthGrants.clientId))
    .innerJoin(members, eq(members.id, oauthGrants.memberId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(
      and(
        grantIsLive(at),
        isNull(oauthGrants.connectionId),
        memberId ? eq(oauthGrants.memberId, memberId) : undefined,
      ),
    )
    .orderBy(desc(oauthGrants.createdAt), oauthGrants.id);
  return rows.map(({ grant, client, member, roleKey }) => ({
    id: grant.id,
    clientName: grant.clientName,
    site: siteOf(client),
    scopes: cleanScopes(grant.scopes),
    createdAt: grant.createdAt,
    lastUsedAt: grant.lastUsedAt,
    member: { ...member, isOwner: roleKey === "owner" },
  }));
}

/** `tool`: the tool gave its access back itself. */
export type EndReason = "member" | "owner" | "tool" | "code_reused" | "renewal_reused";

/** Ends a connection and removes its tokens. Returns the row when it was still live. */
export async function endGrantRow(
  tx: Pick<Db, "update" | "delete">,
  id: string,
  reason: EndReason,
  at: Date,
): Promise<typeof oauthGrants.$inferSelect | null> {
  const [row] = await tx
    .update(oauthGrants)
    .set({ endedAt: at, endedReason: reason })
    .where(and(eq(oauthGrants.id, id), isNull(oauthGrants.endedAt)))
    .returning();
  if (!row) return null;
  // Renewal tokens stay as hashes, so a copy presented later is still recognised; access ends at once.
  await tx.delete(oauthTokens).where(and(eq(oauthTokens.grantId, id), eq(oauthTokens.kind, "access")));
  return row;
}

/** Ends a connected app at once. */
export async function endGrant(
  deps: TokenDeps,
  actor: ToolActor,
  id: string,
  reach: EndReach,
): Promise<EndResult> {
  const gone = {
    ok: false,
    status: 404,
    code: "not_found",
    message: "That connected app was not found.",
  } as const;
  if (!UUID.test(id)) return gone;
  return deps.db.transaction(async (tx) => {
    const [found] = await tx
      .select({ memberId: oauthGrants.memberId })
      .from(oauthGrants)
      .where(
        and(
          eq(oauthGrants.id, id),
          isNull(oauthGrants.endedAt),
          reaches(tx, oauthGrants.memberId, actor.memberId, reach),
        ),
      );
    if (!found) return gone;
    const own = found.memberId === actor.memberId;
    const row = await endGrantRow(tx, id, own ? "member" : "owner", deps.now ? deps.now() : new Date());
    if (!row) return gone;
    await record(tx, {
      action: "tools.app_ended",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      targetType: "connected_app",
      targetId: row.id,
      targetLabel: row.clientName,
      details: own ? {} : { ofMember: row.memberId },
    });
    return { ok: true } as const;
  });
}
