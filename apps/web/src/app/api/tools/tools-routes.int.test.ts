import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accessTokens,
  activityLog,
  apps,
  oauthClients,
  oauthGrants,
  toolConnections,
} from "@studio/core/db/schema";
import { setToolSettings, readToolSettings, type ToolSettings } from "@studio/core/tools/access";
import { hashAccessToken } from "@studio/core/tools/tokens";
import { TEST_SECRET } from "@studio/core/testing/auth-fixture";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { connectionsText } from "../../../lib/connections-text";
import { toolsText } from "../../../lib/tools-text";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../testing/web-fixture";

type Handler = (request: Request) => Promise<Response>;
type WithId = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;

/** The page reads the member from the request it renders for. */
const page = vi.hoisted(() => ({ cookie: "", chosen: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: page.cookie }),
  cookies: async () => ({ get: () => (page.chosen ? { value: page.chosen } : undefined) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const CLIENT = "client-for-tests";
let fx: WebFixture;
let owner: SignedIn;
let admin: SignedIn;
let editor: SignedIn;
let writer: SignedIn;
let saveSettings: Handler;
let create: Handler;
let endToken: WithId;
let endApp: WithId;
type PageOf = (props: { searchParams: Promise<{ app?: string }> }) => Promise<React.ReactElement>;
let McpPage: PageOf;
let ScriptsPage: PageOf;
/** The log is append-only, so each test looks past the entries of the tests before it. */
let before: Set<unknown>;

beforeAll(async () => {
  fx = await createWebFixture();
  owner = await fx.signIn("owner");
  admin = await fx.signIn("admin");
  editor = await fx.signIn("editor");
  writer = await fx.signIn("writer", ["shop"]);
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop" },
    { slug: "notes", name: "Notes" },
  ]);
  await fx.auth.db
    .insert(oauthClients)
    .values({ clientId: CLIENT, kind: "registered", name: "Test client", redirectUris: [] });
  ({ PUT: saveSettings } = await import("./settings/route"));
  ({ POST: create } = await import("./tokens/route"));
  ({ DELETE: endToken } = await import("./tokens/[id]/route"));
  ({ DELETE: endApp } = await import("./apps/[id]/route"));
  ({ default: McpPage } = (await import("../../(studio)/developers/mcp/page")) as unknown as {
    default: PageOf;
  });
  ({ default: ScriptsPage } = (await import("../../(studio)/developers/api/scripts/page")) as unknown as {
    default: PageOf;
  });
});
afterAll(() => fx.close());

const allow = (value: Partial<ToolSettings>) =>
  setToolSettings(
    fx.auth.db,
    { memberId: owner.memberId, email: "owner@example.com", name: "Test owner", ip: null },
    { access: "everyone", readOnly: false, publishing: false, ...value },
  );
beforeEach(async () => {
  await fx.auth.db.delete(accessTokens);
  await fx.auth.db.delete(oauthGrants);
  await fx.auth.db.delete(toolConnections);
  await allow({});
  await fx.auth.temp.sql`update sessions set preview_role_id = null`;
  before = new Set((await fx.auth.db.select().from(activityLog)).map((row) => row.id));
});

const logged = async (action: string) =>
  (await fx.auth.db.select().from(activityLog)).filter((r) => r.action === action && !before.has(r.id));
const send = (path: string, who: SignedIn | null, method: string, body?: unknown) =>
  fx.request(path, who, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
const put = (who: SignedIn, body: unknown) => saveSettings(send("/api/tools/settings", who, "PUT", body));
const VALID = { name: "Nightly report", scopes: ["read"], days: 30, apps: null };
const post = (who: SignedIn | null, body: unknown = VALID) =>
  create(send("/api/tools/tokens", who, "POST", body));
const made = async (who: SignedIn, body: unknown = VALID) =>
  (await (await post(who, body)).json()) as { id: string; name: string; token: string };
const remove = (handler: WithId, what: "tokens" | "apps", who: SignedIn, id: string) =>
  handler(send(`/api/tools/${what}/${id}`, who, "DELETE"), { params: Promise.resolve({ id }) });
async function grantOf(who: SignedIn): Promise<string> {
  const [row] = await fx.auth.db
    .insert(oauthGrants)
    .values({ clientId: CLIENT, memberId: who.memberId, clientName: "Test client", scopes: ["read"] })
    .returning();
  return row!.id;
}
const tokenRow = async (id: string) =>
  (await fx.auth.db.select().from(accessTokens)).find((row) => row.id === id);
const grantRow = async (id: string) =>
  (await fx.auth.db.select().from(oauthGrants)).find((row) => row.id === id);

describe("PUT /api/tools/settings", () => {
  const OPEN = { access: "owners", readOnly: true, publishing: false };

  it("saves an Owner's choice and logs it", async () => {
    const res = await put(owner, OPEN);
    expect(res.status).toBe(200);
    expect(await readToolSettings(fx.auth.db)).toEqual(OPEN);
    expect((await logged("tools.settings_changed")).map((r) => r.memberId)).toEqual([owner.memberId]);
  });

  it("refuses an Admin, leaves the setting alone and records the attempt", async () => {
    const res = await put(admin, OPEN);
    expect(res.status).toBe(403);
    expect((await readToolSettings(fx.auth.db)).access).toBe("everyone");
    const [refused] = await logged("access.refused");
    expect(refused).toMatchObject({
      memberId: admin.memberId,
      details: { permission: "workspace.setup", status: 403 },
    });
  });

  it("refuses an Owner who previews another role, and a value it does not know", async () => {
    expect((await put(owner, { access: "all" })).status).toBe(400);
    await fx.preview(owner, "writer");
    expect((await put(owner, OPEN)).status).toBe(403);
    expect((await readToolSettings(fx.auth.db)).access).toBe("everyone");
  });
});

describe("POST /api/tools/tokens", () => {
  it("gives a Writer their own token once and keeps only a hash", async () => {
    const res = await post(writer, { ...VALID, apps: ["shop"] });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; token: string };
    expect(Object.keys(body).sort()).toEqual(["id", "name", "token"]);
    const row = await tokenRow(body.id);
    expect(row).toMatchObject({ memberId: writer.memberId, apps: ["shop"], scopes: ["read"] });
    expect(row!.tokenHash).toBe(hashAccessToken(TEST_SECRET, body.token));
    expect(JSON.stringify(row)).not.toContain(body.token);
    expect(JSON.stringify(await logged("tools.token_created"))).not.toContain(body.token);
  });

  it("names the field that is wrong, and refuses an app the member does not reach", async () => {
    for (const [body, field] of [
      [{ ...VALID, name: " " }, "name"],
      [{ ...VALID, scopes: [] }, "scopes"],
      [{ ...VALID, days: 366 }, "days"],
      [{ ...VALID, apps: ["notes"] }, "apps"],
    ] as const) {
      const res = await post(writer, body);
      expect(res.status, field).toBe(400);
      expect(((await res.json()) as { field: string }).field).toBe(field);
    }
    expect(await fx.auth.db.select().from(accessTokens)).toEqual([]);
  });

  it("follows the workspace setting: off for everyone, Owners only", async () => {
    await allow({ access: "off" });
    const off = await post(owner);
    expect(off.status).toBe(403);
    expect(((await off.json()) as { error: string }).error).toBe("tools_off");
    await allow({ access: "owners" });
    expect((await post(admin)).status).toBe(403);
    expect((await post(owner)).status).toBe(201);
  });

  it("refuses in a role preview, without a session, without the CSRF token and from another site", async () => {
    await fx.preview(owner, "writer");
    const preview = await post(owner);
    expect(preview.status).toBe(403);
    expect(((await preview.json()) as { error: string }).error).toBe("preview_read_only");
    expect((await post(null)).status).toBe(401);
    expect((await post({ ...writer, csrf: "wrong" })).status).toBe(403);
    const elsewhere = send("/api/tools/tokens", writer, "POST", VALID);
    elsewhere.headers.set("origin", "https://elsewhere.example.com");
    expect((await create(elsewhere)).status).toBe(403);
    expect(await fx.auth.db.select().from(accessTokens)).toEqual([]);
  });
});

describe("ending access", () => {
  it("lets a member end their own token and app, also while tools are off", async () => {
    const { id } = await made(writer);
    const app = await grantOf(writer);
    await allow({ access: "off" });
    expect((await remove(endToken, "tokens", writer, id)).status).toBe(200);
    expect((await remove(endApp, "apps", writer, app)).status).toBe(200);
    expect((await tokenRow(id))!.revokedAt).not.toBeNull();
    expect(await grantRow(app)).toMatchObject({ endedReason: "member" });
    expect((await remove(endToken, "tokens", writer, id)).status).toBe(404);
  });

  it("answers 404 for another member's, for an Owner's also to an Admin, and for something that is not an id", async () => {
    const { id } = await made(owner);
    const app = await grantOf(owner);
    for (const who of [writer, admin]) {
      expect((await remove(endToken, "tokens", who, id)).status).toBe(404);
      expect((await remove(endApp, "apps", who, app)).status).toBe(404);
    }
    expect((await remove(endApp, "apps", admin, "1 or 1")).status).toBe(404);
    expect((await tokenRow(id))!.revokedAt).toBeNull();
    expect((await grantRow(app))!.endedAt).toBeNull();
  });

  it("lets whoever manages connections end a member's, and records whose it was", async () => {
    const { id } = await made(writer);
    const app = await grantOf(writer);
    expect((await remove(endToken, "tokens", admin, id)).status).toBe(200);
    expect((await remove(endApp, "apps", admin, app)).status).toBe(200);
    expect((await logged("tools.token_revoked"))[0]).toMatchObject({
      memberId: admin.memberId,
      details: { ofMember: writer.memberId },
    });
  });

  it("lets an Owner end everyone's, but not while previewing another role", async () => {
    const { id } = await made(writer);
    const app = await grantOf(writer);
    await fx.preview(owner, "writer");
    expect((await remove(endToken, "tokens", owner, id)).status).toBe(404);
    expect((await remove(endApp, "apps", owner, app)).status).toBe(404);
    await fx.auth.temp.sql`update sessions set preview_role_id = null`;
    expect((await remove(endToken, "tokens", owner, id)).status).toBe(200);
    expect((await remove(endApp, "apps", owner, app)).status).toBe(200);
    expect(await grantRow(app)).toMatchObject({ endedReason: "owner" });
    expect((await logged("tools.token_revoked"))[0]!.details).toEqual({ ofMember: writer.memberId });
  });
});

describe("what the pages send to each role", () => {
  async function sent(Page: PageOf, who: SignedIn, chosen: string): Promise<string> {
    page.cookie = who.cookie;
    page.chosen = chosen;
    const { ToastProvider } = await import("@studio/ui");
    const tree = await Page({ searchParams: Promise.resolve({}) });
    return renderToStaticMarkup(createElement(ToastProvider, null, tree));
  }
  /** The page MCP. */
  const render = (who: SignedIn, chosen = "") => sent(McpPage, who, chosen);
  /** The page API, Scripts. */
  const scripts = (who: SignedIn, chosen = "") => sent(ScriptsPage, who, chosen);
  const SETTINGS = "Who may create their own connection";
  const CREATE = "Create a connection";
  const TOKEN = "Create an access token";
  const OTHERS = "Connections of other members";

  it("fresh Studio: off, the Owner gets the setting, others hear who can turn it on", async () => {
    await fx.auth.temp.sql`delete from settings where key = 'tools.access'`;
    const forOwner = await render(owner);
    expect(forOwner).toContain(SETTINGS);
    expect(forOwner).toContain("Connected tools are off. Choose who may create a connection, then save.");
    expect(forOwner).not.toContain(CREATE);
    for (const who of [admin, writer]) {
      const html = await render(who);
      expect(html).toContain("An Owner can turn tools on, on the MCP page.");
      expect(html).not.toContain(SETTINGS);
      expect(html).not.toContain(CREATE);
    }
    for (const who of [owner, admin, writer]) {
      const html = await scripts(who);
      expect(html).toContain(toolsText.tokensOffTitle);
      expect(html).not.toContain(TOKEN);
      expect(html.includes('href="/developers/mcp"')).toBe(who === owner);
    }
  });

  it("open: everyone can create their own; only who manages sees the others' section", async () => {
    for (const who of [owner, admin, writer]) {
      const html = await render(who);
      expect(html).toContain(CREATE);
      expect(html).not.toContain(TOKEN);
      expect(html.includes(OTHERS)).toBe(who !== writer);
      const api = await scripts(who);
      expect(api).toContain(TOKEN);
      expect(api).toContain("http://localhost:3000/api/v1");
      expect(api).toContain('href="/api/v1/openapi.json"');
      expect(api).not.toContain(CREATE);
    }
  });

  it("not among the chosen: no button and no token, but an Admin can still create for others", async () => {
    await allow({ access: "chosen", roles: [], members: [writer.memberId] });
    expect(await render(writer)).toContain(CREATE);
    const forAdmin = await render(admin);
    expect(forAdmin).toContain("You cannot create your own connection");
    expect(forAdmin).toContain(CREATE);
    const tokensOfAdmin = await scripts(admin);
    expect(tokensOfAdmin).toContain(toolsText.notYouTokenTitle);
    expect(tokensOfAdmin).not.toContain(TOKEN);
    await allow({ access: "owners" });
    const forWriter = await render(writer);
    expect(forWriter).toContain("When somebody makes one for you, it appears here.");
    expect(forWriter).not.toContain(CREATE);
  });

  it("a connection: its member and who manages see it, another member does not", async () => {
    const actor = { memberId: admin.memberId };
    await fx.auth.db.insert(toolConnections).values({
      code: "abcdefghjkmnpqrs",
      memberId: writer.memberId,
      name: "Shop texts",
      scopes: ["read"],
      apps: ["shop"],
      createdBy: actor.memberId,
    });
    const forWriter = await render(writer);
    for (const text of ["Shop texts", "Only Shop", "Made by Test admin"]) expect(forWriter).toContain(text);
    expect(forWriter).not.toContain("Pause");
    const forAdmin = await render(admin);
    for (const text of ["Shop texts", "Test writer", "Pause"]) expect(forAdmin).toContain(text);
    expect(await render(editor)).not.toContain("Shop texts");
    // An empty list does not say that nobody has one when another app is chosen.
    const forNotes = await render(admin, "notes");
    expect(forNotes).not.toContain("Shop texts");
    expect(forNotes).toContain(connectionsText.othersEmptyFor("Notes"));
    expect(forNotes).not.toContain(connectionsText.othersEmpty);
    expect(forNotes).toContain(toolsText.hiddenTools(1));
    expect(await render(editor, "notes")).not.toContain(toolsText.hiddenTools(1));
  });

  it("shows a member their own tokens and apps, who manages everyone's with names, and nobody a token", async () => {
    const { token } = await made(writer, { ...VALID, name: "Writer script", apps: ["shop"] });
    await made(admin, { ...VALID, name: "Admin script" });
    await grantOf(writer);
    const forWriter = await scripts(writer);
    for (const text of ["Writer script", `ends in ${token.slice(-4)}`, "Only Shop"])
      expect(forWriter).toContain(text);
    for (const text of ["Admin script", "Test client"]) expect(forWriter).not.toContain(text);
    const appsOfWriter = await render(writer);
    expect(appsOfWriter).toContain("Test client");
    expect(appsOfWriter).not.toContain("Writer script");
    await made(owner, { ...VALID, name: "Owner script" });
    const forAdmin = await scripts(admin);
    for (const text of ["Writer script", "Owner script", "Only an Owner can end this"])
      expect(forAdmin).toContain(text);
    const forOwner = await scripts(owner);
    expect(forOwner).not.toContain("Only an Owner can end this");
    for (const text of [toolsText.othersTokensHeading, "Writer script", "Admin script", "Test writer"])
      expect(forOwner).toContain(text);
    expect(forOwner + forWriter + forAdmin).not.toContain(token);
    const appsForOwner = await render(owner);
    for (const text of [toolsText.othersAppsHeading, "Test client", "Test writer"])
      expect(appsForOwner).toContain(text);
    // With an app chosen: what reaches it, and how many do not.
    const forNotes = await scripts(owner, "notes");
    for (const text of ["Admin script", "Owner script", toolsText.onlyAppTokens("Notes")])
      expect(forNotes).toContain(text);
    expect(forNotes).not.toContain("Writer script");
    expect(forNotes).toContain(toolsText.hiddenTokens(1));
    // The Writer works on Shop only, so what they connected without a limit does not reach Notes either.
    const appsForNotes = await render(owner, "notes");
    for (const text of [SETTINGS, toolsText.onlyApp("Notes"), toolsText.hiddenTools(1)])
      expect(appsForNotes).toContain(text);
    expect(appsForNotes).not.toContain("Test client");
    const forShop = await scripts(owner, "shop");
    expect(forShop).toContain("Writer script");
    expect(forShop).not.toContain("not shown");
    // Previewing a role shows what that role sees.
    await fx.preview(owner, "writer");
    expect(await render(owner)).not.toContain(SETTINGS);
    expect(await scripts(owner)).not.toContain("Writer script");
  });
});
