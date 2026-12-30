import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { accessTokens, members, oauthGrants, oauthTokens, roles, toolConnections } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";
import { effectiveScope } from "../rbac/scope";
import type { ToolSettings } from "./access";
import { connectionIsLive, isSelfMade } from "./connections";
import { ACCESS_PREFIX, grantIsLive, hashAppToken } from "./grants";
import { cleanScopes, type ToolScope } from "./scopes";
import { hashAccessToken, TOKEN_PREFIX } from "./tokens";

/** What a call came with: a personal access token, or the access of a connected app. */
export type Credential = {
  kind: "token" | "app";
  /** The row's ID. Limits and repeat keys are counted per credential. */
  id: string;
  /** The token's or the app's name, as it is shown in the activity log. */
  name: string;
  scopes: ToolScope[];
  firstUse: boolean;
  /** The connection the app signed in with. Its limits are already in `scopes` and in the session's apps. */
  connection: {
    id: string;
    code: string;
    scopes: ToolScope[];
    paused: boolean;
    /** Made by the member themselves, so the setting for that decides about its calls. */
    selfMade: boolean;
  } | null;
};

export type BearerSession = {
  credential: Credential;
  /** The member as they are now, before anything is taken away. */
  full: GuardSession;
};

/** No tool reaches these, whatever its scopes are and whoever made it. */
const NEVER: readonly Permission[] = [
  "workspace.setup",
  "workspace.roles",
  "workspace.members",
  "workspace.github",
  "workspace.tools",
  "ai.use",
  "ai.connect",
];
/** Only with the publish scope, and only while the workspace allows publishing. */
const PUBLISHING: readonly Permission[] = ["blog.publish", "social.schedule", "social.approve"];
/**
 * Only with the scope of the same name. Locking a doc needs that scope too, by its operation: `marketing.manage` is also
 * for projects, which come with the scopes to read and write.
 */
const DOCS: readonly Permission[] = ["marketing.docs"];

/** The Authorization header's token, or null. A token in the address is never looked at. */
export function bearerToken(request: Request): string | null {
  const match = /^Bearer ([A-Za-z0-9._~+/=-]{8,256})$/i.exec(
    request.headers.get("authorization")?.trim() ?? "",
  );
  return match?.[1] ?? null;
}

const memberColumns = {
  id: members.id,
  email: members.email,
  name: members.name,
  appScope: members.appScope,
} as const;

/** Finds who a bearer token acts for: a live token or connected app of an active member. Null for anything else. */
export async function resolveBearer(
  deps: { db: Db; secret: string },
  token: string,
  at: Date,
): Promise<BearerSession | null> {
  if (token.startsWith(TOKEN_PREFIX)) {
    const [row] = await deps.db
      .select({ token: accessTokens, member: memberColumns, role: roles })
      .from(accessTokens)
      .innerJoin(members, eq(members.id, accessTokens.memberId))
      .innerJoin(roles, eq(roles.id, members.roleId))
      .where(
        and(
          eq(accessTokens.tokenHash, hashAccessToken(deps.secret, token)),
          isNull(accessTokens.revokedAt),
          gt(accessTokens.expiresAt, at),
          eq(members.status, "active"),
        ),
      );
    if (!row) return null;
    return {
      credential: {
        kind: "token",
        id: row.token.id,
        name: row.token.name,
        scopes: cleanScopes(row.token.scopes),
        firstUse: row.token.lastUsedAt === null,
        connection: null,
      },
      full: session(row.member, row.role, row.token.apps),
    };
  }
  if (token.startsWith(ACCESS_PREFIX)) {
    const [row] = await deps.db
      .select({ grant: oauthGrants, member: memberColumns, role: roles, connection: toolConnections })
      .from(oauthTokens)
      .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grantId))
      .innerJoin(members, eq(members.id, oauthGrants.memberId))
      .innerJoin(roles, eq(roles.id, members.roleId))
      .leftJoin(toolConnections, eq(toolConnections.id, oauthGrants.connectionId))
      .where(
        and(
          eq(oauthTokens.tokenHash, hashAppToken(deps.secret, "access", token)),
          eq(oauthTokens.kind, "access"),
          gt(oauthTokens.expiresAt, at),
          grantIsLive(at),
          eq(members.status, "active"),
          or(isNull(oauthGrants.connectionId), connectionIsLive(at)),
        ),
      );
    if (!row) return null;
    const { connection } = row;
    const limits = connection && cleanScopes(connection.scopes);
    return {
      credential: {
        kind: "app",
        id: row.grant.id,
        name: row.grant.clientName,
        scopes: cleanScopes(row.grant.scopes).filter((scope) => !limits || limits.includes(scope)),
        firstUse: row.grant.lastUsedAt === null,
        connection: connection && {
          id: connection.id,
          code: connection.code,
          scopes: limits!,
          paused: connection.pausedAt !== null,
          selfMade: isSelfMade(connection),
        },
      },
      full: session(row.member, row.role, connection?.apps ?? null),
    };
  }
  return null;
}

function session(
  member: { id: string; email: string; name: string; appScope: string[] | null },
  role: typeof roles.$inferSelect,
  apps: string[] | null,
): GuardSession {
  return {
    member: { ...member, appScope: effectiveScope(member.appScope, role.appScope, apps) },
    role: { id: role.id, key: role.builtInKey, name: role.name, permissions: role.permissions },
    preview: null,
  };
}

/** The session the services see: the member's permissions without what tools never get or are not allowed now. */
export function narrow(
  full: GuardSession,
  scopes: readonly ToolScope[],
  settings: ToolSettings,
): GuardSession {
  const publishing = scopes.includes("publish") && settings.publishing && !settings.readOnly;
  const taken = new Set<string>([
    ...NEVER,
    ...(publishing ? [] : PUBLISHING),
    ...(scopes.includes("docs") ? [] : DOCS),
  ]);
  return {
    ...full,
    tool: true,
    role: { ...full.role, permissions: full.role.permissions.filter((p) => !taken.has(p)) },
  };
}

const TOUCH_MS = 60_000;

/** Notes the last use, at most once a minute, and writes the first use into the activity log. */
export async function noteUse(
  db: Db,
  { credential, full }: BearerSession,
  at: Date,
  ip: string | null,
): Promise<void> {
  const table = credential.kind === "token" ? accessTokens : oauthGrants;
  const touched = await db
    .update(table)
    .set({ lastUsedAt: at })
    .where(
      and(
        eq(table.id, credential.id),
        credential.firstUse
          ? isNull(table.lastUsedAt)
          : or(isNull(table.lastUsedAt), lt(table.lastUsedAt, new Date(at.getTime() - TOUCH_MS))),
      ),
    )
    .returning({ id: table.id });
  if (!credential.firstUse || touched.length === 0) return;
  await record(db, {
    action: credential.kind === "token" ? "tools.token_first_used" : "tools.app_first_used",
    memberId: full.member.id,
    actorEmail: full.member.email,
    actorName: full.member.name,
    ip,
    targetType: credential.kind === "token" ? "access_token" : "connected_app",
    targetId: credential.id,
    targetLabel: credential.name,
    details: { scopes: credential.scopes },
  });
}
