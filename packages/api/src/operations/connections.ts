import type { GuardSession } from "@studio/core/rbac/authorize";
import { readToolSettings } from "@studio/core/tools/access";
import {
  changeConnection,
  createConnections,
  endConnection,
  isManager,
  listConnections,
  MAX_AT_ONCE,
} from "@studio/core/tools/connections";
import { endGrant, listGrants } from "@studio/core/tools/grants";
import { MAX_TOOL_DAYS } from "@studio/core/tools/limits";
import { TOOL_SCOPES } from "@studio/core/tools/scopes";
import {
  listAccessTokens,
  revokeAccessToken,
  type EndReach,
  type TokenDeps,
} from "@studio/core/tools/tokens";
import { z } from "zod";
import {
  idField,
  iso,
  isoOrNull,
  operation,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";

/**
 * The connections of other programs to the Studio. Only the assistant has these, so no program can give itself or
 * another one more than it was allowed. The address with a connection's code stays on the page, which hides it too.
 * Whose connections somebody may change is decided in tools/connections.ts.
 */

const message = z.string().describe("What happened, in words for people.");
const link = z.string().describe("The page in the Studio.");
const done = z.object({ link, message });
const answer = (ctx: OperationContext, text: string, page = "/developers/mcp") => ({
  link: new URL(page, ctx.studio.appUrl).href,
  message: text,
});
const tokensOf = ({ studio }: OperationContext): TokenDeps => ({
  db: studio.db,
  secret: studio.auth.secret,
  now: studio.now,
});
const reachOf = ({ role }: Pick<GuardSession, "role">): EndReach => ({
  everyone: role.permissions.includes("workspace.tools"),
  exceptOwners: !role.permissions.includes("workspace.setup"),
});
const acting = (ctx: OperationContext) => ({ session: ctx.session, ip: ctx.actor.ip });

const MINE = { area: "connections", scope: "write", only: "assistant", permissions: null } as const;
const PLAIN = { destructive: false, public: false };
const GIVES = { destructive: false, public: false, access: true };
const ENDS = { destructive: true, public: false };

const connectionId = { id: idField("the connection, as list_connections gives it") };
const name = z.string().min(1).max(60).describe("A name that says which program uses it.");
const scopes = z
  .array(z.enum(TOOL_SCOPES))
  .min(1)
  .describe(
    "What it may do. read, write for drafts, publish for what the public sees, docs for the team's docs.",
  );
const days = z
  .number()
  .int()
  .min(1)
  .max(MAX_TOOL_DAYS)
  .nullable()
  .describe("It ends after this many days. null: it works until it is ended.");
const apps = z
  .array(z.string().min(1).max(63))
  .min(1)
  .max(200)
  .nullable()
  .describe("The short names of the apps it reaches. null: every app its member works on.");
const limits = { name, scopes, days, apps };
const made = done.extend({ ids: z.array(z.uuid()).describe("The IDs of the connections.") });
const whose = z.string().describe("Whose it is.");

export const connectionsOperations: readonly Operation[] = [
  operation({
    ...MINE,
    name: "list_connections",
    title: "List the connected programs",
    description:
      "The MCP connections, connected apps and access tokens: the person's own, and those of everybody for somebody who manages connections. An access token itself is never shown.",
    scope: "read",
    http: { method: "GET", path: "/connections" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: z.object({
      connections: z.array(
        z.object({
          id: z.uuid().describe("The connection's ID."),
          name: z.string().describe("Its name."),
          member: whose,
          scopes: z.array(z.string()).describe("What it may do."),
          apps: z.array(z.string()).nullable().describe("The apps it reaches. null: all of its member."),
          state: z.enum(["on", "paused", "ended"]).describe("ended: its last day has passed."),
          until: time.nullable().describe("When it ends, UTC. null: no end date."),
          programs: z.array(z.string()).describe("The programs that signed in with it."),
          lastUsed: time.nullable().describe("When it was last used, UTC."),
        }),
      ),
      connectedApps: z.array(
        z.object({
          id: z.uuid().describe("The ID to end it with."),
          name: z.string().describe("The app's name."),
          member: whose,
          scopes: z.array(z.string()).describe("What it may do."),
          lastUsed: time.nullable().describe("When it was last used, UTC."),
        }),
      ),
      accessTokens: z.array(
        z.object({
          id: z.uuid().describe("The ID to end it with."),
          name: z.string().describe("The token's name."),
          member: whose,
          lastFour: z.string().describe("Its last four characters."),
          scopes: z.array(z.string()).describe("What it may do."),
          until: time.describe("When it ends, UTC."),
          ended: z.boolean().describe("true: its last day has passed."),
        }),
      ),
    }),
    async run(ctx) {
      const { session } = ctx;
      const deps = tokensOf(ctx);
      const of = isManager(session) ? null : session.member.id;
      const [connections, grants, tokens] = await Promise.all([
        listConnections(deps, of),
        listGrants(deps, of),
        listAccessTokens(deps, of),
      ]);
      const person = (m: { name: string; email: string }) => m.name || m.email;
      return {
        connections: connections.map((c) => ({
          id: c.id,
          name: c.name,
          member: person(c.member),
          scopes: c.scopes,
          apps: c.apps,
          state: c.state,
          until: isoOrNull(c.expiresAt),
          programs: [...new Set(c.clients.map((program) => program.name))],
          lastUsed: isoOrNull(c.lastUsedAt),
        })),
        connectedApps: grants.map((g) => ({
          id: g.id,
          name: g.clientName,
          member: person(g.member),
          scopes: g.scopes,
          lastUsed: isoOrNull(g.lastUsedAt),
        })),
        accessTokens: tokens.map((t) => ({
          id: t.id,
          name: t.name,
          member: person(t.member),
          lastFour: t.lastFour,
          scopes: t.scopes,
          until: iso(t.expiresAt),
          ended: t.ended,
        })),
      };
    },
  }),

  operation({
    ...MINE,
    name: "create_my_connection",
    title: "Create a connection for me",
    description:
      "Makes an MCP connection for a program of the person, such as Claude or an editor. Its address for the program is on the page then.",
    http: { method: "POST", path: "/connections" },
    marks: GIVES,
    input: z.strictObject(limits),
    output: made,
    async run(ctx, input) {
      return connected(ctx, [ctx.session.member.id], input);
    },
  }),

  operation({
    ...MINE,
    name: "create_member_connections",
    title: "Create connections for members",
    description:
      "Makes one connection for each of these members, every one with an address of its own that works only when that member signs in.",
    permissions: ["workspace.tools"],
    http: { method: "POST", path: "/connections/members" },
    marks: GIVES,
    input: z.strictObject({
      members: z
        .array(z.uuid())
        .min(1)
        .max(MAX_AT_ONCE)
        .describe("The IDs of the members, as list_team gives them."),
      ...limits,
    }),
    output: made,
    async run(ctx, { members, ...input }) {
      return connected(ctx, members, input);
    },
  }),

  operation({
    ...MINE,
    name: "change_connection",
    title: "Change a connection",
    description:
      "Changes what is sent and leaves the rest. paused stops every program that uses the connection until it is switched on again. A program that is signed in gets less at once; only the person can give it more, on the page API & MCP.",
    http: { method: "PATCH", path: "/connections/{id}" },
    marks: GIVES,
    input: z.strictObject({
      ...connectionId,
      name: name.optional(),
      scopes: scopes.optional(),
      days: days.optional(),
      apps: apps.optional(),
      paused: z.boolean().optional().describe("true pauses it, false lets it work again."),
    }),
    output: done,
    async run(ctx, { id, ...change }) {
      const settings = await readToolSettings(ctx.studio.db);
      unwrap(await changeConnection(tokensOf(ctx), acting(ctx), settings, id, change));
      return answer(ctx, "The connection is changed.");
    },
  }),

  operation({
    ...MINE,
    name: "end_connection",
    title: "End a connection",
    description: "Ends a connection and the access of every program that uses it, for good.",
    http: { method: "DELETE", path: "/connections/{id}" },
    marks: ENDS,
    input: z.strictObject(connectionId),
    output: done,
    async run(ctx, { id }) {
      const settings = await readToolSettings(ctx.studio.db);
      unwrap(await endConnection(tokensOf(ctx), acting(ctx), settings, id));
      return answer(ctx, "The connection has ended.");
    },
  }),

  operation({
    ...MINE,
    name: "end_connected_app",
    title: "End a connected app",
    description: "Ends the access of one app, for good. It can ask to be connected again.",
    http: { method: "DELETE", path: "/connected-apps/{id}" },
    marks: ENDS,
    input: z.strictObject({ id: idField("the app, as list_connections gives it") }),
    output: done,
    async run(ctx, { id }) {
      unwrap(await endGrant(tokensOf(ctx), ctx.actor, id, reachOf(ctx.session)));
      return answer(ctx, "The app has no access any more.");
    },
  }),

  operation({
    ...MINE,
    name: "end_access_token",
    title: "End an access token",
    description: "Ends an access token for good. A new one is made on the page, where it is shown once.",
    http: { method: "DELETE", path: "/access-tokens/{id}" },
    marks: ENDS,
    input: z.strictObject({ id: idField("the token, as list_connections gives it") }),
    output: done,
    async run(ctx, { id }) {
      unwrap(await revokeAccessToken(tokensOf(ctx), ctx.actor, id, reachOf(ctx.session)));
      return answer(ctx, "The token has ended.", "/developers/api/scripts");
    },
  }),
];

async function connected(
  ctx: OperationContext,
  members: string[],
  limitsInput: { name: string; scopes: string[]; days: number | null; apps: string[] | null },
) {
  const { made: list } = unwrap(
    await createConnections(
      tokensOf(ctx),
      acting(ctx),
      await readToolSettings(ctx.studio.db),
      members,
      limitsInput,
    ),
  );
  return {
    ...answer(
      ctx,
      list.length === 1
        ? "The connection is ready. Copy its address on the page."
        : `${list.length} connections are ready. Their addresses are on the page.`,
    ),
    ids: list.map((c) => c.id),
  };
}
