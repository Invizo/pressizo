import { join } from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { BUILT_IN_ROLES, isPermission, type Permission } from "../packages/core/src/rbac/permissions";
import { PLAN_PERMISSIONS } from "../packages/core/src/plan/access";
import { SEARCH_PERMISSIONS } from "../packages/core/src/search/search";
import { CATALOGUE, EVERYTHING } from "../packages/api/src/catalogue";
import { SAME_AS } from "../packages/api/src/testing/places";
import { allPages } from "../apps/web/src/lib/nav";
import { routesOf, scanWebApp } from "../apps/web/src/lib/route-manifest";
import { csrfTokensOf, withDb } from "./db";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

// Task 20.3. For every built-in role and one custom role, every route handler of the Studio is called over HTTP
// and every Studio page is opened. What is allowed and what is refused is compared with the permission matrix
// (specs/access-control: BUILT_IN_ROLES) and with what each route is for. The expected permission of each route
// is written out here by hand, not read from the route, so a route that asks for the wrong permission shows up.
// There are no server actions in this app (the manifest test fails on one that is not guarded); the sweep checks
// the manifest has none, so a new action cannot slip past it.

/**
 * One permission, a list of which any one is enough, or no permission at all. "bearer" is for tools: it takes an access
 * token or a connected app and never the session cookie, whatever the role (see the tools' sweep below). "website" is for
 * websites: it reads with a website key, never with the cookie, and no method can change anything.
 */
type Need = Permission | readonly Permission[] | "signed-in" | "public" | "bearer" | "website";
const SESSION_ID = "00000000-0000-4000-8000-000000000000";

/** "METHOD /path" with ids as [id], [slug], [sha], [network], mapped to what the route needs. */
const ROUTES: Record<string, Need> = {
  "PATCH /api/backup/settings": "workspace.setup",
  "POST /api/backup/run": "workspace.setup",
  "POST /api/backup/storages": "workspace.setup",
  "PATCH /api/backup/storages/[id]": "workspace.setup",
  "DELETE /api/backup/storages/[id]": "workspace.setup",
  "POST /api/backup/storages/[id]/validate": "workspace.setup",
  "GET /api/backup/executions/[id]/download": "workspace.setup",
  "DELETE /api/backup/executions/[id]": "workspace.setup",
  "POST /api/backup/executions/clean": "workspace.setup",
  "GET /api/backup/import": "workspace.setup",
  "POST /api/backup/import": "workspace.setup",
  "POST /api/backup/import/check": "workspace.setup",
  "POST /api/backup/import/file": "workspace.setup",
  "POST /api/account/preview": "workspace.roles",
  "POST /api/account/preview/exit": "workspace.roles",
  "POST /api/account/sessions/revoke": "signed-in",
  "POST /api/account/sessions/revoke-others": "signed-in",
  "POST /api/account/theme": "signed-in",
  "POST /api/account/profile": "signed-in",
  "POST /api/account/bio": "signed-in",
  "POST /api/account/email": "signed-in",
  "POST /api/account/email/confirm": "signed-in",
  "POST /api/account/email/cancel": "signed-in",
  "POST /api/account/password": "signed-in",
  "POST /api/account/password/request": "signed-in",
  "GET /api/account/picture": "signed-in",
  "POST /api/account/picture": "signed-in",
  "POST /api/account/picture/remove": "signed-in",
  "GET /api/accounts": "social.accounts",
  "PATCH /api/accounts/[id]": "social.accounts",
  "DELETE /api/accounts/[id]": "social.accounts",
  "GET /api/accounts/[id]/picture": "social.accounts",
  "PATCH /api/accounts/[id]/queue": "social.accounts",
  "PATCH /api/accounts/[id]/slots": "social.accounts",
  "POST /api/accounts/bluesky": "social.accounts",
  "GET /api/accounts/callback/[network]": "social.accounts",
  "POST /api/accounts/connect": "social.accounts",
  "POST /api/accounts/pending/[id]/confirm": "social.accounts",
  "DELETE /api/accounts/pending/[id]": "social.accounts",
  "GET /api/accounts/pending/[id]/picture": "social.accounts",
  "GET /api/activity/export": "workspace.activity",
  "POST /api/apps": "workspace.apps",
  "POST /api/apps/[slug]": "workspace.apps",
  "PATCH /api/apps/[slug]": "workspace.apps",
  "DELETE /api/apps/[slug]": "workspace.apps",
  "POST /api/apps/[slug]/terms": "blog.categories",
  "POST /api/apps/[slug]/terms/[id]": "blog.categories",
  "DELETE /api/apps/[slug]/terms/[id]": "blog.categories",
  "GET /api/website-keys": "workspace.setup",
  "POST /api/website-keys": "workspace.setup",
  "DELETE /api/website-keys/[id]": "workspace.setup",
  "PUT /api/website-keys/pause": "workspace.setup",
  "PUT /api/workspace/time-zone": "workspace.setup",
  "PUT /api/workspace/name": "workspace.setup",
  "POST /api/posts-storage": "workspace.github",
  "POST /api/auth/request-code": "public",
  "POST /api/auth/verify-code": "public",
  "POST /api/auth/sign-in": "public",
  "POST /api/auth/register": "public",
  "POST /api/auth/register/confirm": "public",
  "POST /api/auth/password/request": "public",
  "POST /api/auth/password/reset": "public",
  "POST /api/auth/sign-out": "signed-in",
  "POST /api/calendar/blog/[id]/move": "blog.publish",
  "POST /api/calendar/social/[id]/move": "social.draft",
  "PUT /api/calendar/shown": [
    "blog.view",
    "social.draft",
    "social.schedule",
    "social.approve",
    "social.accounts",
  ],
  "DELETE /api/accounts/setup/[network]": "workspace.setup",
  "GET /api/accounts/setup/[network]": "workspace.setup",
  "PUT /api/accounts/setup/[network]": "workspace.setup",
  "GET /api/ai/connection": "ai.use",
  "POST /api/ai/connection": "ai.connect",
  "POST /api/ai/connection/remove": "signed-in",
  "POST /api/ai/connection/share": "ai.connect",
  "POST /api/ai/connection/use": "ai.use",
  "POST /api/ai/cover": "ai.use",
  "GET /api/ai/model": "ai.use",
  "POST /api/ai/model": "ai.use",
  "GET /api/ai/picture-model": "workspace.setup",
  "POST /api/ai/picture-model": "workspace.setup",
  "POST /api/ai/suggest": "ai.use",
  "POST /api/assistant/changes": "ai.use",
  "GET /api/assistant/chats": "ai.use",
  "DELETE /api/assistant/chats/[id]": "ai.use",
  "GET /api/assistant/chats/[id]": "ai.use",
  "PATCH /api/assistant/chats/[id]": "ai.use",
  "GET /api/assistant/mentions": "ai.use",
  "POST /api/assistant/messages": "ai.use",
  "DELETE /api/github/app": "workspace.setup",
  "GET /api/github/app/callback": "workspace.setup",
  "POST /api/github/app/create": "workspace.setup",
  "POST /api/github/branch": "workspace.github",
  "GET /api/github/branches": "workspace.github",
  "GET /api/github/callback": "workspace.github",
  "GET /api/github/find": "workspace.github",
  "GET /api/github/repositories": "workspace.github",
  "POST /api/github/connect": "workspace.github",
  "POST /api/github/disconnect": "workspace.github",
  "GET /api/github/install": "workspace.github",
  "DELETE /api/github/installations/[id]": "workspace.setup",
  "POST /api/github/installations/[id]/approve": "workspace.setup",
  "POST /api/github/refresh": "workspace.github",
  "POST /api/github/site": "workspace.github",
  "POST /api/github/webhook": "public",
  "GET /api/health/live": "public",
  "GET /api/health/ready": "public",
  "PATCH /api/ideas/[id]": PLAN_PERMISSIONS,
  "DELETE /api/ideas/[id]": PLAN_PERMISSIONS,
  "POST /api/ideas/[id]/brief": "marketing.docs",
  "POST /api/ideas/[id]/to-post": "blog.write",
  "POST /api/ideas/[id]/to-social": "social.draft",
  "POST /api/ideas": PLAN_PERMISSIONS,
  "POST /api/invite/accept": "public",
  "POST /api/invite/request-code": "public",
  "GET /api/marketing/docs": "marketing.docs",
  "POST /api/marketing/docs": "marketing.docs",
  "GET /api/marketing/docs/deleted": "marketing.docs",
  "GET /api/marketing/docs/people": "marketing.docs",
  "GET /api/marketing/docs/templates": "marketing.docs",
  "GET /api/marketing/docs/templates/[id]": "marketing.docs",
  "DELETE /api/marketing/docs/templates/[id]": "marketing.docs",
  "GET /api/marketing/docs/[id]": "marketing.docs",
  "PATCH /api/marketing/docs/[id]": "marketing.docs",
  "DELETE /api/marketing/docs/[id]": "marketing.docs",
  "POST /api/marketing/docs/[id]/move": "marketing.docs",
  "POST /api/marketing/docs/[id]/lock": "marketing.manage",
  "POST /api/marketing/docs/[id]/restore": "marketing.docs",
  "GET /api/marketing/docs/[id]/steps": "marketing.docs",
  "POST /api/marketing/docs/[id]/steps": "marketing.docs",
  "POST /api/marketing/docs/[id]/leave": "marketing.docs",
  "GET /api/marketing/docs/[id]/names": "marketing.docs",
  "GET /api/marketing/docs/[id]/table": "marketing.docs",
  "POST /api/marketing/docs/[id]/table": "marketing.docs",
  "GET /api/marketing/docs/[id]/table/rows": "marketing.docs",
  "POST /api/marketing/docs/[id]/table/rows": "marketing.docs",
  "GET /api/marketing/docs/[id]/table/stamp": "marketing.docs",
  "GET /api/marketing/docs/[id]/values": "marketing.docs",
  "PATCH /api/marketing/docs/[id]/values": "marketing.docs",
  "POST /api/marketing/docs/[id]/links": "marketing.docs",
  "GET /api/marketing/docs/[id]/comments": "marketing.docs",
  "POST /api/marketing/docs/[id]/comments": "marketing.docs",
  "PATCH /api/marketing/docs/[id]/comments/[commentId]": "marketing.docs",
  "DELETE /api/marketing/docs/[id]/comments/[commentId]": "marketing.docs",
  "GET /api/marketing/docs/[id]/versions": "marketing.docs",
  "POST /api/marketing/docs/[id]/versions": "marketing.docs",
  "GET /api/marketing/docs/[id]/versions/[versionId]": "marketing.docs",
  "POST /api/marketing/docs/[id]/versions/[versionId]": "marketing.docs",
  "POST /api/marketing/docs/[id]/template": "marketing.docs",
  "GET /api/marketing/docs/[id]/to-post": "blog.write",
  "POST /api/marketing/docs/[id]/to-post": "blog.write",
  "POST /api/media/[id]/blog-copy": "blog.upload",
  "GET /api/media/[id]/file": "blog.view",
  "GET /api/media/[id]": "blog.view",
  "PATCH /api/media/[id]": "blog.upload",
  "DELETE /api/media/[id]": "blog.upload",
  "GET /api/media": "blog.view",
  "POST /api/media": "blog.upload",
  "GET /api/notifications": "signed-in",
  "POST /api/notifications": "signed-in",
  "POST /api/posts/[id]/approve": "blog.publish",
  "POST /api/posts/[id]/author": "blog.publish",
  "POST /api/posts/[id]/delete": "blog.delete",
  "PUT /api/posts/[id]/draft": "blog.write",
  "GET /api/posts/[id]/history/[sha]": "blog.view",
  "GET /api/posts/[id]/history": "blog.view",
  "POST /api/posts/[id]/restore": "blog.write",
  "POST /api/posts/[id]/save": "blog.write",
  "POST /api/posts/[id]/send-back": "blog.publish",
  "POST /api/posts/[id]/move": "blog.write",
  "POST /api/posts/[id]/send-for-review": "blog.write",
  "POST /api/posts/[id]/take-back": "blog.write",
  "POST /api/posts/[id]/undelete": "blog.delete",
  "POST /api/posts/[id]/visibility": "blog.publish",
  "POST /api/posts": "blog.write",
  "PATCH /api/roles/[id]": "workspace.roles",
  "DELETE /api/roles/[id]": "workspace.roles",
  "POST /api/roles": "workspace.roles",
  "PATCH /api/skills/[id]": PLAN_PERMISSIONS,
  "DELETE /api/skills/[id]": PLAN_PERMISSIONS,
  "POST /api/skills": PLAN_PERMISSIONS,
  "PUT /api/autopilot": "social.draft",
  "DELETE /api/autopilot": "social.draft",
  "POST /api/social/posts/[id]/approve": "social.approve",
  "POST /api/social/posts/[id]/publish-now": "social.schedule",
  "POST /api/social/posts/[id]/queue": "social.draft",
  "POST /api/social/posts/[id]/reschedule": "social.draft",
  "POST /api/social/posts/[id]/retry": "social.schedule",
  "GET /api/social/posts/[id]": "social.draft",
  "DELETE /api/social/posts/[id]": "social.draft",
  "POST /api/social/posts/[id]/duplicate": "social.draft",
  "POST /api/social/posts/[id]/share": "social.draft",
  "DELETE /api/social/posts/[id]/share": "social.draft",
  "GET /api/social/slots": "social.draft",
  "GET /api/search": SEARCH_PERMISSIONS,
  "POST /api/social/posts/[id]/send-back": "social.approve",
  "POST /api/social/posts/[id]/to-drafts": "social.draft",
  "POST /api/social/posts": "social.draft",
  "POST /api/team/invites/[id]/resend": "workspace.members",
  "DELETE /api/team/invites/[id]": "workspace.members",
  "POST /api/team/invites": "workspace.members",
  "POST /api/team/members/[id]": "workspace.members",
  "GET /api/team/members/[id]/picture": "workspace.members",
  "POST /api/team/registrations/[id]": "workspace.members",
  "PUT /api/tools/settings": "workspace.setup",
  "POST /api/tools/tokens": "signed-in",
  "DELETE /api/tools/tokens/[id]": "signed-in",
  "DELETE /api/tools/apps/[id]": "signed-in",
  "POST /api/tools/connections": "signed-in",
  "POST /api/tools/connections/members": "workspace.tools",
  "PATCH /api/tools/connections/[id]": "signed-in",
  "DELETE /api/tools/connections/[id]": "signed-in",
  "POST /api/oauth/consent": "signed-in",
  "GET /.well-known/oauth-authorization-server": "public",
  "GET /.well-known/oauth-protected-resource": "public",
  "GET /.well-known/oauth-protected-resource/mcp": "public",
  "GET /.well-known/oauth-protected-resource/mcp/[code]": "public",
  "POST /oauth/register": "public",
  "POST /oauth/token": "public",
  "POST /oauth/revoke": "public",
  "GET /api/v1/openapi.json": "public",
  // A short link in a published post: anybody may follow it.
  "GET /l/[code]": "public",
  // The page for a client: whoever has the address may read it and answer, without an account.
  "GET /show/[token]/file/[id]": "public",
  "POST /show/[token]/answer": "public",
  "HEAD /l/[code]": "public",
  "GET /api/v1/[[...path]]": "bearer",
  "POST /api/v1/[[...path]]": "bearer",
  "PUT /api/v1/[[...path]]": "bearer",
  "PATCH /api/v1/[[...path]]": "bearer",
  "DELETE /api/v1/[[...path]]": "bearer",
  "POST /mcp": "bearer",
  "POST /mcp/[code]": "bearer",
  "GET /api/content/v1/openapi.json": "public",
  ...Object.fromEntries(
    ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].flatMap((method) => [
      [`${method} /api/content/v1/[app]/posts`, "website"],
      [`${method} /api/content/v1/[app]/posts/[slug]`, "website"],
      [`${method} /api/content/v1/[app]/categories`, "website"],
      [`${method} /api/content/v1/[app]/images/[file]`, "public"],
      [`${method} /api/content/v1/[app]/authors/[file]`, "public"],
      [`${method} /api/content/v1/[...path]`, "public"],
    ]),
  ),
  "GET /api/work/people": "marketing.tasks",
  "GET /api/work/projects": "marketing.tasks",
  "POST /api/work/projects": "marketing.manage",
  "GET /api/work/projects/[id]": "marketing.tasks",
  "PATCH /api/work/projects/[id]": "marketing.manage",
  "POST /api/work/projects/[id]/archive": "marketing.manage",
  "GET /api/work/projects/[id]/deleted": "marketing.tasks",
  "GET /api/work/tasks": "marketing.tasks",
  "POST /api/work/tasks": "marketing.tasks",
  "GET /api/work/tasks/[id]": "marketing.tasks",
  "PATCH /api/work/tasks/[id]": "marketing.tasks",
  "DELETE /api/work/tasks/[id]": "marketing.tasks",
  "POST /api/work/tasks/[id]/restore": "marketing.tasks",
  "POST /api/work/tasks/[id]/parts": "marketing.tasks",
  "PATCH /api/work/tasks/[id]/parts/[partId]": "marketing.tasks",
  "DELETE /api/work/tasks/[id]/parts/[partId]": "marketing.tasks",
  "POST /api/work/tasks/[id]/comments": "marketing.tasks",
  "DELETE /api/work/tasks/[id]/comments/[commentId]": "marketing.tasks",
};

function needOf(place: string): Need {
  if (isPermission(place)) return place;
  if (!place.startsWith("/")) return ROUTES[place]!;
  const page = allPages().find((p) => p.href === place);
  if (!page) throw new Error(`no page ${place}`);
  return page.anyOf ?? "signed-in";
}

/** The route files the scan finds, as "METHOD /api/path". */
function scannedRoutes(): { actions: string[]; routes: string[] } {
  const { entries } = scanWebApp(join(import.meta.dirname, "../apps/web/src"));
  return {
    actions: entries.filter((e) => e.kind !== "route").map((e) => `${e.file}#${e.name}`),
    routes: routesOf(entries),
  };
}

const ROLES: { key: string; name: string; permissions: readonly Permission[] }[] = [
  ...BUILT_IN_ROLES,
  // Holds some of each kind, none of the rest: it catches a route that checks the wrong permission.
  {
    key: "custom",
    name: "Sweep custom",
    permissions: ["blog.publish", "social.approve", "workspace.activity"],
  },
  // A starting role after an Owner edited it (Writer with publish added and social drafts taken away). Roles are
  // ordinary rows, so an edited one must be judged by what it holds now, not by what it started as.
  {
    key: "edited",
    name: "Sweep edited",
    permissions: ["blog.view", "blog.write", "blog.upload", "blog.publish", "ai.use"],
  },
];
const isOwnRow = (key: string) => key === "custom" || key === "edited";
const email = (key: string) => `sweep-${key}@example.com`;

/** The websites' API only reads: without a key 401, and 405 for every other method, whoever asks. */
const websiteAnswer = (route: string) => (/^(GET|HEAD) /.test(route) ? 401 : 405);

test("the sweep covers exactly the routes and actions the app has", () => {
  const { actions, routes } = scannedRoutes();
  expect(actions, "server actions need their own sweep rows").toEqual([]);
  expect(routes.sort()).toEqual(Object.keys(ROUTES).sort());
});

test("a tool needs the same permission as the page or route that does the same", () => {
  const sorted = (need: Need | null) => (need === null ? "signed-in" : [need].flat().sort().join(", "));
  expect(Object.fromEntries(EVERYTHING.map((o) => [o.name, sorted(o.permissions)]))).toEqual(
    Object.fromEntries(Object.entries(SAME_AS).map(([name, place]) => [name, sorted(needOf(place))])),
  );
});

const concrete = (route: string) =>
  route
    .replace("[[...path]]", "posts")
    .replace("[id]", SESSION_ID)
    .replace(/\[(commentId|partId|versionId)\]/, SESSION_ID)
    .replace("[slug]", "nope")
    .replace("[app]", "nope")
    .replace("[sha]", "abc123")
    // Well formed, so the address answers like the one of a connection that exists.
    .replace("[code]", "abcdefghjkmnpqrs")
    .replace("[network]", "x");

/** A harmless call: ids that exist nowhere and empty bodies, so an allowed call ends in a 4xx and changes nothing. */
async function call(request: APIRequestContext, route: string, token: string | null, baseURL: string) {
  const [method, path] = route.split(" ") as [string, string];
  const headers: Record<string, string> = { origin: new URL(baseURL).origin };
  if (token) headers["x-csrf-token"] = token;
  const res = await request.fetch(concrete(path), {
    method,
    headers,
    data: method === "GET" || method === "HEAD" ? undefined : {},
    maxRedirects: 0,
    failOnStatusCode: false,
  });
  const body = (await res.text()).slice(0, 400);
  return { status: res.status(), body };
}

const refused = (r: { status: number; body: string }) =>
  r.status === 403 && r.body.includes("Your role does not allow this.");

/** Every member may connect tools, and tools may publish: only the role can refuse then. */
const allowTools = () =>
  withDb(
    (sql) =>
      sql`insert into settings (key, value)
          values ('tools.access', ${sql.json({ access: "everyone", readOnly: false, publishing: true })})
          on conflict (key) do update set value = excluded.value`,
  );

test.describe("role by role", () => {
  // Nothing here depends on the screen size or theme, so it runs once.
  test.skip(({ viewport }) => (viewport?.width ?? 1280) < 1000, "runs once, in the wide project");

  test.beforeAll(async () => {
    await withDb(async (sql) => {
      await sql`delete from repo_connection`;
      await sql`delete from github_installations`;
      await sql`delete from sessions where member_id in (select id from members where email like 'sweep-%')`;
      await sql`delete from members where email like 'sweep-%'`;
      await sql`delete from roles where name in ('Sweep custom', 'Sweep edited')`;
      for (const r of ROLES.filter((r) => isOwnRow(r.key))) {
        await sql`insert into roles (name, permissions) values (${r.name}, ${[...r.permissions]})`;
      }
      for (const r of ROLES) {
        await sql`insert into members (email, name, role_id)
          select ${email(r.key)}, ${"Sweep " + r.name}, id from roles
          where ${isOwnRow(r.key) ? sql`name = ${r.name}` : sql`built_in_key = ${r.key}`}`;
      }
    });
  });
  test.afterAll(async () => {
    await withDb(async (sql) => {
      await sql`delete from settings where key = 'tools.access'`;
      await sql`delete from notifications where member_id in (select id from members where email like 'sweep-%')`;
      await sql`delete from sessions where member_id in (select id from members where email like 'sweep-%')`;
      await sql`delete from verifications where identifier like '%-otp-sweep-%'`;
      await sql`delete from members where email like 'sweep-%'`;
      await sql`delete from roles where name in ('Sweep custom', 'Sweep edited')`;
    });
  });

  for (const role of ROLES) {
    test(`${role.name}: every route and page allows or refuses as the matrix says`, async ({
      browser,
      playwright,
      baseURL,
    }) => {
      test.setTimeout(240_000);
      await resetSignInLimits();
      const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
      const page = await context.newPage();
      await signInThroughUi(page, email(role.key));
      const token = (await csrfTokensOf(email(role.key)))[0]!;
      await allowTools();
      const mismatches: string[] = [];
      const has = (p: Permission) => role.permissions.includes(p);

      for (const [route, need] of Object.entries(ROUTES)) {
        if (need === "public") continue;
        if (route === "POST /api/auth/sign-out") continue; // ends the session: called last
        const r = await call(context.request, route, token, baseURL!);
        if (need === "bearer") {
          if (r.status !== 401) mismatches.push(`${route}: took the session cookie, got ${r.status}`);
          continue;
        }
        if (need === "website") {
          const expected = websiteAnswer(route);
          if (r.status !== expected) mismatches.push(`${route}: should answer ${expected}, got ${r.status}`);
          continue;
        }
        const allowed = need === "signed-in" || [need].flat().some((p) => has(p as Permission));
        if (allowed && (r.status === 401 || refused(r)))
          mismatches.push(`${route}: ${role.name} should be allowed, got ${r.status} ${r.body.slice(0, 80)}`);
        if (!allowed && !refused(r))
          mismatches.push(`${route}: ${role.name} should be refused, got ${r.status} ${r.body.slice(0, 80)}`);
      }

      // Pages: the navigation says which permissions open each page; the page must agree.
      const pages = allPages().map((i) => ({ path: i.href, anyOf: i.anyOf }));
      pages.push({ path: `/posts/${SESSION_ID}`, anyOf: ["blog.view"] });
      pages.push({ path: `/tasks/projects/${SESSION_ID}`, anyOf: ["marketing.tasks"] });
      for (const { path, anyOf } of pages) {
        // Followed: the short address of Backup leads to its first tab, and the refusal is on that tab.
        const res = await context.request.get(path, { failOnStatusCode: false });
        const html = await res.text();
        // The shared denied state: "It needs the "<permission>" permission. An Owner or Admin can change that on the Roles page."
        const denied = /permission\. An Owner or Admin can change that on the Roles page/.test(html);
        const allowed = !anyOf || anyOf.some(has);
        if (res.status() >= 500) mismatches.push(`page ${path}: ${role.name} got ${res.status()}`);
        else if (allowed && (denied || res.status() === 403))
          mismatches.push(`page ${path}: ${role.name} should open it but was denied`);
        else if (!allowed && !denied)
          mismatches.push(`page ${path}: ${role.name} should be denied (status ${res.status()})`);
      }

      // A tool of this member: every operation over the API, and the list of tools over MCP. The Owner's own call to
      // the settings above has an empty body, which changes nothing.
      const made = await context.request.post("/api/tools/tokens", {
        headers: { origin: new URL(baseURL!).origin, "x-csrf-token": token },
        data: { name: "Sweep", scopes: ["read", "write", "publish", "docs"], days: 1, apps: null },
      });
      expect(made.status()).toBe(201);
      const { token: bearer } = (await made.json()) as { token: string };
      // Without the cookies, so nothing but the token speaks for the member.
      const tool = await playwright.request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { authorization: `Bearer ${bearer}` },
      });
      const open: string[] = [];
      for (const [i, operation] of CATALOGUE.entries()) {
        if (i % 20 === 0)
          await withDb((sql) => sql`delete from rate_limit_counters where bucket like 'tool-%'`);
        const need = needOf(SAME_AS[operation.name]!);
        const { method, path } = operation.http;
        const res = await tool.fetch(
          `/api/v1${path.replace("{slug}", "nope").replace(/\{\w+\}/g, SESSION_ID)}`,
          {
            method,
            data: method === "GET" ? undefined : {},
            failOnStatusCode: false,
          },
        );
        const body = await res.text();
        const denied = res.status() === 403 && body.includes('"forbidden"');
        const allowed = need === "signed-in" || [need].flat().some((p) => has(p as Permission));
        if (allowed) open.push(operation.name);
        if (allowed ? denied || res.status() === 401 || res.status() >= 500 : !denied)
          mismatches.push(
            `tool ${operation.name}: ${role.name} should be ${allowed ? "allowed" : "refused"}, got ${res.status()} ${body.slice(0, 120)}`,
          );
      }
      const listed = await tool.post("/mcp", {
        headers: { accept: "application/json, text/event-stream" },
        data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      });
      const { result } = (await listed.json()) as { result: { tools: { name: string }[] } };
      expect(result.tools.map((t) => t.name).sort()).toEqual(open.sort());
      await tool.dispose();

      const out = await call(context.request, "POST /api/auth/sign-out", token, baseURL!);
      expect(out.status).toBeLessThan(400);
      expect(mismatches).toEqual([]);
      await context.close();
    });
  }

  test("someone signed out is refused by every guarded route with 401, and pages send them to sign-in", async ({
    playwright,
    baseURL,
  }) => {
    // While tools are off, their addresses say that instead, before they look at who is calling.
    await allowTools();
    const anon = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const wrong: string[] = [];
    for (const [route, need] of Object.entries(ROUTES)) {
      if (need === "public") continue;
      const r = await call(anon, route, null, baseURL!);
      const expected = need === "website" ? websiteAnswer(route) : 401;
      if (r.status !== expected) wrong.push(`${route}: signed out got ${r.status}`);
    }
    for (const item of allPages()) {
      const res = await anon.get(item.href, { maxRedirects: 0, failOnStatusCode: false });
      if (res.status() < 300 || res.status() >= 400)
        wrong.push(`page ${item.href}: signed out got ${res.status()}`);
    }
    expect(wrong).toEqual([]);
    await anon.dispose();
  });
});
