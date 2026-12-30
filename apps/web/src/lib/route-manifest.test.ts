import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkActionSource,
  checkRouteSource,
  hasInlineUseServer,
  scanWebApp,
  stripComments,
} from "./route-manifest";

const srcDir = join(import.meta.dirname, "..");

/**
 * The only routes and actions allowed to skip the permission guard, keyed by "file" for routes
 * or "file#export" for actions. Every entry says why. A new entry needs a reason a reviewer accepts:
 * anything that reads or changes workspace data belongs behind guardRequest / guardAction.
 */
const NO_PERMISSION_NEEDED: Record<string, string> = {
  // Public: sign-in has to work before there is a session. They are limited per address and per IP and
  // answer the same for members and strangers (specs/identity-auth).
  "app/api/auth/request-code/route.ts": "public sign-in: asks for an emailed code",
  "app/api/auth/verify-code/route.ts": "public sign-in: exchanges a code for a session",
  "app/api/auth/sign-in/route.ts": "public sign-in: exchanges an address and password for a session",
  "app/api/auth/password/request/route.ts": "public sign-in: mails a code to choose a new password",
  "app/api/auth/password/reset/route.ts": "public sign-in: the emailed code is the guard for a new password",
  // Public: a stranger creates an account. It has no role and no session until a member with workspace.members
  // approves it, or an open invite to the same confirmed address applies.
  "app/api/auth/register/route.ts": "public registration: stores an unconfirmed account and mails a code",
  "app/api/auth/register/confirm/route.ts":
    "public registration: the emailed code plus the password confirm the account",
  // Public: an invitee has no session yet. The single-use invite token in the body is the credential and a
  // code mailed to the invited address completes it (specs/team-membership, accepting an invite).
  "app/api/invite/request-code/route.ts": "public invite: mails a code to the invited address",
  "app/api/invite/accept/route.ts":
    "public invite: the invite link plus its emailed code create the member and session",
  // For the readers of published posts. It leads only to addresses that members put in a post.
  "app/l/[code]/route.ts": "public: a short link of a published post, answered with a redirect",
  // For clients without an account. The address holds 32 random bytes and is the guard: it leads to one post, ends, and
  // is limited per network address (specs/client-review).
  "app/show/[token]/file/[id]/route.ts": "public: a picture of the one post that a client's page shows",
  "app/show/[token]/answer/route.ts": "public: what the client says about that post; it approves nothing",
  // For websites, not for members: the website key is the guard, in packages/core/src/website/guard.ts. It reads the
  // visible posts of one app and never the sign-in cookie.
  "app/api/content/v1/[app]/posts/route.ts": "website key: the visible posts of its app",
  "app/api/content/v1/[app]/posts/[slug]/route.ts": "website key: one visible post of its app",
  "app/api/content/v1/[app]/categories/route.ts":
    "website key: the categories that visible posts of its app have",
  "app/api/content/v1/[app]/images/[file]/route.ts":
    "public: only pictures that a visible post shows, for the browsers of a website's visitors",
  "app/api/content/v1/[app]/authors/[file]/route.ts":
    "public: only the picture of who wrote a visible post and a bio, where the website may name authors",
  "app/api/content/v1/openapi.json/route.ts":
    "public: the description of that API, without data of this Studio",
  "app/api/content/v1/[...path]/route.ts": "public: 404 for every other address of that API",
  // Self-service: the handler requires a live session, the same origin and a CSRF token, and acts only
  // on the caller's own account or sessions. No role needs to hold a permission to sign out or pick a theme.
  "app/api/auth/sign-out/route.ts": "self-service: ends the caller's own session",
  "app/api/notifications/route.ts": "self-service: the caller's own in-app notices",
  "app/api/ai/connection/remove/route.ts":
    "self-service: removes the caller's own stored AI key; needs no permission so a person who lost AI writing help can still delete it",
  "app/api/account/theme/route.ts": "self-service: the caller's own theme",
  "app/api/account/profile/route.ts": "self-service: the caller's own name",
  "app/api/account/bio/route.ts": "self-service: what the caller says about themselves",
  "app/api/account/picture/route.ts": "self-service: the caller's own picture",
  "app/api/account/picture/remove/route.ts": "self-service: the caller's own picture",
  "app/api/account/password/route.ts":
    "self-service: the caller's own password, with the present one or an emailed code",
  "app/api/account/password/request/route.ts": "self-service: mails a code to the caller's own address",
  "app/api/account/email/route.ts": "self-service: mails a code for the caller's own new address",
  "app/api/account/email/confirm/route.ts": "self-service: changes the caller's own address with that code",
  "app/api/account/email/cancel/route.ts": "self-service: drops the caller's own pending address",
  "app/api/account/sessions/revoke/route.ts": "self-service: the caller's own sessions",
  "app/api/account/sessions/revoke-others/route.ts": "self-service: the caller's own sessions",
  // Self-service through toolMember(): live session, same origin and CSRF token. A token can never do more than its
  // member, the workspace setting decides whether one may be made, and every call with it is authorized again.
  "app/api/tools/tokens/route.ts":
    "self-service: makes an access token for the caller, while the workspace lets them connect tools",
  "app/api/tools/tokens/[id]/route.ts":
    "self-service: ends the caller's own access token; another member's only with workspace.tools, else 404",
  "app/api/tools/apps/[id]/route.ts":
    "self-service: ends the caller's own connected app; another member's only with workspace.tools, else 404",
  "app/api/tools/connections/route.ts":
    "self-service: makes a connection for the caller, while the workspace lets them create their own",
  "app/api/tools/connections/[id]/route.ts":
    "self-service: changes or ends the caller's own connection; another member's only with workspace.tools, checked in core",
  // Public: GitHub calls this. The X-Hub-Signature-256 HMAC of the raw body, checked with a timing safe compare
  // before anything is read (specs/github-sync), is the guard; a wrong or missing signature gets 401.
  "app/api/github/webhook/route.ts": "public webhook: the GitHub signature over the raw body is the guard",
  // Public: the description of the API is the same for every Studio of a version and holds no workspace data.
  "app/api/v1/openapi.json/route.ts": "public document: describes the API, no data",
  // Public: a tool reads these before anyone is signed in. They hold this Studio's own addresses, no data
  // (specs/mcp-server, clients find the sign-in by themselves).
  "app/.well-known/oauth-protected-resource/route.ts": "public document: which sign-in belongs to /mcp",
  "app/.well-known/oauth-protected-resource/mcp/route.ts": "public document: which sign-in belongs to /mcp",
  "app/.well-known/oauth-protected-resource/mcp/[code]/route.ts":
    "public document: which sign-in belongs to a connection's address; the code is not looked up",
  "app/.well-known/oauth-authorization-server/route.ts": "public document: the addresses of that sign-in",
  // Public: the sign-in for tools (specs/external-access). A tool has no session; the secret it sends is the
  // credential, checked against a keyed hash. Registration gives no access and is refused while tools are off.
  "app/oauth/register/route.ts": "public: a tool introduces itself, limited per network address",
  "app/oauth/token/route.ts":
    "public: the one-time code with its PKCE verifier, or the renewal token, is the guard",
  "app/oauth/revoke/route.ts": "public: the token that is given back is the guard",
  // Self-service: the handler requires a live session, the same origin and a CSRF token, no role preview and the
  // workspace's setting for tools. What is allowed never goes beyond the member's own role.
  "app/api/oauth/consent/route.ts": "self-service: the caller's own answer to a tool's request",
  // Health probes for the container platform: no data, no session.
  "app/api/health/live/route.ts": "health probe: process is up",
  "app/api/health/ready/route.ts": "health probe: dependencies are reachable",
};

describe("route manifest: every route handler and server action calls the guard", () => {
  const { entries, inlineUseServer } = scanWebApp(srcDir);

  const key = (e: { file: string; kind: string; name: string }) =>
    e.kind === "route" ? e.file : `${e.file}#${e.name}`;

  it("finds the routes (the scan is not silently empty)", () => {
    expect(entries.filter((e) => e.kind === "route").length).toBeGreaterThanOrEqual(8);
  });

  it("has no unguarded route handler or server action outside the allowlist", () => {
    const unguarded = entries.filter((e) => !e.guarded && !(key(e) in NO_PERMISSION_NEEDED));
    expect(
      unguarded.map((e) => `${e.kind} ${key(e)}`),
      "these must call guardRequest() or guardAction() (apps/web/src/lib/guard.ts), or be added to the allowlist with a reason",
    ).toEqual([]);
  });

  it("keeps the allowlist honest: no entry for something that is gone or now guarded", () => {
    const byKey = new Map(entries.map((e) => [key(e), e]));
    const stale = Object.keys(NO_PERMISSION_NEEDED).filter((k) => {
      const entry = byKey.get(k);
      return !entry || entry.guarded;
    });
    expect(stale).toEqual([]);
  });

  it("accepts a bearer token only on the API and MCP addresses, never on a route of the pages", () => {
    const withTokens = [...new Set(entries.map((e) => e.file))].filter((file) =>
      /\b(guardTool|resolveBearer|bearerToken)\s*\(/.test(readFileSync(join(srcDir, file), "utf8")),
    );
    expect(withTokens.sort()).toEqual([
      "app/api/v1/[[...path]]/route.ts",
      "app/mcp/[code]/route.ts",
      "app/mcp/route.ts",
    ]);
  });

  it("does not allow 'use server' inside a function (it would hide an action from this scan)", () => {
    expect(inlineUseServer).toEqual([]);
  });
});

describe("route manifest: the scan itself", () => {
  it("fails a route method that does not call the guard", () => {
    const entries = checkRouteSource(
      "app/api/x/route.ts",
      `import { guardRequest } from "../lib/guard";
export async function GET(request: Request) { const g = await guardRequest(request, "blog.view"); return Response.json({}); }
export async function POST(request: Request) { return Response.json({ changed: true }); }`,
    );
    expect(entries.map((e) => [e.name, e.guarded])).toEqual([
      ["GET", true],
      ["POST", false],
    ]);
  });

  it("does not count a commented-out guard call", () => {
    const entries = checkRouteSource(
      "r",
      `export async function POST() {\n  // await guardRequest(request, "blog.write");\n  /* authorize(s, "x") */\n  return Response.json({});\n}`,
    );
    expect(entries[0]!.guarded).toBe(false);
  });

  it("checks each exported server action on its own", () => {
    const entries = checkActionSource(
      "app/(studio)/posts/actions.ts",
      `"use server";
export async function savePost() { const g = await guardAction("blog.write"); return g; }
export async function deletePost() { return { ok: true }; }`,
    );
    expect(entries.map((e) => [e.name, e.guarded])).toEqual([
      ["savePost", true],
      ["deletePost", false],
    ]);
  });

  it("flags a route with no recognisable handler", () => {
    expect(checkRouteSource("r", "export const dynamic = 'force-dynamic';")[0]!.guarded).toBe(false);
  });

  it("recognises handlers exported as constants and by re-export", () => {
    expect(checkRouteSource("r", `export const POST = async () => authorize(s, "x");`)[0]!.guarded).toBe(
      true,
    );
    expect(
      checkRouteSource("r", `const h = async () => Response.json({});\nexport { h as DELETE };`)[0]!.guarded,
    ).toBe(false);
  });

  it("detects 'use server' inside a function", () => {
    expect(hasInlineUseServer(`export default function P() { async function a() { "use server"; } }`)).toBe(
      true,
    );
    expect(hasInlineUseServer(`"use server";\nexport async function a() {}`)).toBe(false);
    expect(stripComments("a // b\nc")).toBe("a \nc");
  });
});
