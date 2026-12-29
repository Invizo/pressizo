import { eq } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSessionCookie } from "../../auth/cookie";
import { csrfTokenFor } from "../../auth/csrf";
import { createSession, lookupSession } from "../../auth/sessions";
import {
  activityLog,
  members,
  oauthClients,
  oauthCodes,
  oauthGrants,
  oauthTokens,
  rateLimitCounters,
  roles,
  sessions,
} from "../../db/schema";
import { createAuthFixture, TEST_APP_URL, type AuthFixture } from "../../testing/auth-fixture";
import { setToolSettings, type ToolSettings } from "../access";
import { resolveBearer } from "../bearer";
import { cleanUpTools } from "../cleanup";
import { endGrant } from "../grants";
import { handleConsent, openConsent } from "./consent";
import { handleRegister, handleRevoke, handleToken, type OAuthHttpDeps } from "./http";

const RESOURCE = `${TEST_APP_URL}/mcp`;
const RETURN = "http://localhost:51234/callback";
const DOCUMENT = "https://tool.example/client.json";

let fx: AuthFixture;
let deps: OAuthHttpDeps;
/** What the tool's own site answers for its metadata document. */
let site: { status: number; contentType: string; body: string };
let resolved: { address: string; family: number }[];
const transport = vi.fn(async () => site);
let logStart = new Set<unknown>();

beforeAll(async () => {
  fx = await createAuthFixture();
  deps = { ...fx.deps, fetching: { resolve: async () => resolved, transport } };
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(oauthClients);
  await fx.db.delete(rateLimitCounters);
  transport.mockClear();
  resolved = [{ address: "93.184.215.14", family: 4 }];
  site = documentWith({});
  await allow({ access: "everyone", readOnly: false, publishing: true });
  logStart = new Set((await fx.db.select().from(activityLog)).map((row) => row.id));
});

const documentWith = (over: Record<string, unknown>) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify({
    client_id: DOCUMENT,
    client_name: "Test Tool",
    client_uri: "https://tool.example",
    redirect_uris: ["http://localhost/callback", "https://tool.example/return"],
    token_endpoint_auth_method: "none",
    ...over,
  }),
});
const allow = (settings: ToolSettings) =>
  setToolSettings(fx.db, { memberId: fx.ownerId, email: "owner@example.com", name: "", ip: null }, settings);
const logged = async (action: string) =>
  (await fx.db.select().from(activityLog)).filter((row) => row.action === action && !logStart.has(row.id));

type Browser = { memberId: string; cookie: string; csrf: string };
async function signIn(role = "owner"): Promise<Browser> {
  let memberId = fx.ownerId;
  if (role !== "owner") {
    memberId = await fx.addMember(`${role}-${randomBytes(4).toString("hex")}@example.com`);
    const [row] = await fx.db.select().from(roles).where(eq(roles.builtInKey, role));
    await fx.db.update(members).set({ roleId: row!.id }).where(eq(members.id, memberId));
  }
  const { token, session } = await createSession(fx.deps, { memberId });
  return {
    memberId,
    cookie: buildSessionCookie(token, { appUrl: TEST_APP_URL }).split(";")[0]!,
    csrf: csrfTokenFor(session.csrfSecret),
  };
}

const verifier = () => randomBytes(32).toString("base64url");
const challengeOf = (v: string) => createHash("sha256").update(v).digest("base64url");
const requestOf = (v: string, over: Record<string, string | null> = {}) => {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: DOCUMENT,
    redirect_uri: RETURN,
    state: "s-1",
    scope: "read write publish",
    code_challenge: challengeOf(v),
    code_challenge_method: "S256",
    resource: RESOURCE,
    ...over,
  }))
    if (value !== null) query.set(name, value);
  return query;
};

const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  new Request(`${TEST_APP_URL}${path}`, { method: "POST", body, headers });
async function consent(who: Browser, query: URLSearchParams, body: Record<string, unknown> = {}) {
  const res = await handleConsent(
    deps,
    post(
      "/api/oauth/consent",
      JSON.stringify({ query: query.toString(), allow: true, scopes: ["read", "write"], ...body }),
      { cookie: who.cookie, origin: TEST_APP_URL, "x-csrf-token": who.csrf },
    ),
  );
  return { status: res.status, body: (await res.json()) as { location?: string; error?: string } };
}
const form = async (
  handle: typeof handleToken,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
) => {
  const res = await handle(
    deps,
    post("/oauth/token", new URLSearchParams(fields).toString(), {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    }),
  );
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};
const exchange = (code: string, v: string, over: Record<string, string> = {}) =>
  form(handleToken, {
    grant_type: "authorization_code",
    client_id: DOCUMENT,
    redirect_uri: RETURN,
    code,
    code_verifier: v,
    resource: RESOURCE,
    ...over,
  });
const renew = (token: string, over: Record<string, string> = {}) =>
  form(handleToken, { grant_type: "refresh_token", client_id: DOCUMENT, refresh_token: token, ...over });
const works = async (token: string) => (await resolveBearer(fx.deps, token, fx.clock.now)) !== null;

/** From "Allow" to a code. */
async function codeFor(who: Browser, v: string, scopes = ["read", "write"]) {
  const { body } = await consent(who, requestOf(v), { scopes });
  return new URL(body.location!).searchParams.get("code")!;
}
/** The whole way: allow, then exchange. */
async function connect(who: Browser, scopes?: string[]) {
  const v = verifier();
  const { status, body } = await exchange(await codeFor(who, v, scopes), v);
  if (status !== 200) throw new Error(JSON.stringify(body));
  return body as { access_token: string; refresh_token: string; scope: string; expires_in: number };
}
const grants = () => fx.db.select().from(oauthGrants);

describe("allowing a tool", () => {
  it("gives access for one hour that acts as the member, and logs it without the token", async () => {
    const who = await signIn("editor");
    const v = verifier();
    const { body } = await consent(who, requestOf(v));
    const answer = new URL(body.location!);
    expect(`${answer.origin}${answer.pathname}`).toBe(RETURN);
    expect(answer.searchParams.get("state")).toBe("s-1");
    expect(answer.searchParams.get("iss")).toBe(TEST_APP_URL);
    const got = await exchange(answer.searchParams.get("code")!, v);
    expect(got.status).toBe(200);
    expect(got.headers.get("cache-control")).toBe("no-store");
    expect(got.body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "read write" });
    const session = await resolveBearer(fx.deps, got.body.access_token, fx.clock.now);
    expect(session!.full.member.id).toBe(who.memberId);
    expect(session!.credential).toMatchObject({ kind: "app", name: "Test Tool", scopes: ["read", "write"] });

    const [entry] = await logged("tools.app_connected");
    expect(entry).toMatchObject({ memberId: who.memberId, targetLabel: "Test Tool" });
    expect(entry!.details).toMatchObject({ scopes: ["read", "write"], site: "tool.example" });
    const everything = JSON.stringify([
      await fx.db.select().from(activityLog),
      await fx.db.select().from(oauthTokens),
      await fx.db.select().from(oauthCodes),
    ]);
    for (const secret of [got.body.access_token, got.body.refresh_token, answer.searchParams.get("code")!])
      expect(everything).not.toContain(secret);

    fx.clock.advance(3_600_000);
    expect(await works(got.body.access_token)).toBe(false);
  });

  it("gives fewer scopes than the tool asked for, and never more", async () => {
    const who = await signIn();
    expect((await connect(who, ["read", "write"])).scope).toBe("read write");
    const v = verifier();
    const { body } = await consent(who, requestOf(v, { scope: "read" }), {
      scopes: ["read", "write", "publish", "admin"],
    });
    const got = await exchange(new URL(body.location!).searchParams.get("code")!, v);
    expect(got.body.scope).toBe("read");
    expect((await consent(who, requestOf(v), { scopes: [] })).body.error).toBe("nothing_chosen");
  });

  it("tells the tool about a refusal and stores nothing", async () => {
    const { body } = await consent(await signIn(), requestOf(verifier()), { allow: false });
    const answer = new URL(body.location!).searchParams;
    expect(answer.get("error")).toBe("access_denied");
    expect(answer.get("state")).toBe("s-1");
    expect(answer.get("iss")).toBe(TEST_APP_URL);
    expect(answer.get("code")).toBeNull();
    expect(await fx.db.select().from(oauthCodes)).toEqual([]);
    expect(await grants()).toEqual([]);
  });

  it("allows nothing during a role preview, on the page and when the answer is sent directly", async () => {
    const who = await signIn();
    const [viewer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "viewer"));
    await fx.db
      .update(sessions)
      .set({ previewRoleId: viewer!.id })
      .where(eq(sessions.memberId, who.memberId));
    const session = await lookupSession(fx.deps, who.cookie.split("=")[1]!);
    expect(await openConsent(deps, session!, requestOf(verifier()))).toMatchObject({
      kind: "blocked",
      code: "preview_read_only",
    });
    const sent = await consent(who, requestOf(verifier()));
    expect([sent.status, sent.body.error]).toEqual([403, "preview_read_only"]);
    expect(await fx.db.select().from(oauthCodes)).toEqual([]);
    expect(await logged("access.refused")).toHaveLength(1);
    await fx.db.update(sessions).set({ previewRoleId: null });
  });

  it("needs a session, the Studio's own page and its token", async () => {
    const who = await signIn();
    expect((await consent({ ...who, cookie: "" }, requestOf(verifier()))).status).toBe(401);
    expect((await consent({ ...who, csrf: "wrong" }, requestOf(verifier()))).status).toBe(403);
    const foreign = await handleConsent(
      deps,
      post("/api/oauth/consent", "{}", {
        cookie: who.cookie,
        origin: "https://other.example",
        "x-csrf-token": who.csrf,
      }),
    );
    expect(foreign.status).toBe(403);
    expect(await fx.db.select().from(oauthCodes)).toEqual([]);
  });

  it("looks at the request again and trusts nothing the page sent", async () => {
    const who = await signIn();
    const moved = await consent(who, requestOf(verifier(), { redirect_uri: "https://other.example/cb" }));
    expect([moved.status, moved.body.location]).toEqual([400, undefined]);
  });
});

describe("the workspace's setting", () => {
  const open = async (who: Browser) =>
    openConsent(deps, (await lookupSession(fx.deps, who.cookie.split("=")[1]!))!, requestOf(verifier()));

  it("off: the page says so, no document is fetched, and register and token refuse", async () => {
    const who = await signIn();
    const v = verifier();
    const code = await codeFor(who, v);
    const renewal = (await connect(who)).refresh_token;
    transport.mockClear();
    await fx.db.delete(oauthClients).where(eq(oauthClients.clientId, "none"));
    await allow({ access: "off", readOnly: false, publishing: false });
    expect(await open(who)).toMatchObject({ kind: "blocked", code: "tools_off" });
    expect(transport).not.toHaveBeenCalled();
    expect((await consent(who, requestOf(v))).body.error).toBe("tools_off");
    const registered = await handleRegister(deps, post("/oauth/register", "{}"));
    expect([registered.status, ((await registered.json()) as { error: string }).error]).toEqual([
      403,
      "access_denied",
    ]);
    expect(await exchange(code, v)).toMatchObject({ status: 403, body: { error: "access_denied" } });
    expect(await renew(renewal)).toMatchObject({ status: 403, body: { error: "access_denied" } });
    // Nothing was used up: it all works again when an Owner changes the setting back.
    await allow({ access: "everyone", readOnly: false, publishing: false });
    expect((await exchange(code, v)).status).toBe(200);
    expect((await renew(renewal)).status).toBe(200);
  });

  it("Owners only: an Editor cannot allow or renew, an Owner can", async () => {
    const editor = await signIn("editor");
    const { refresh_token } = await connect(editor);
    await allow({ access: "owners", readOnly: false, publishing: false });
    expect(await open(editor)).toMatchObject({ kind: "blocked", code: "tools_owners_only" });
    expect((await consent(editor, requestOf(verifier()))).body.error).toBe("tools_owners_only");
    expect((await renew(refresh_token)).body.error).toBe("access_denied");
    expect(await open(await signIn())).toMatchObject({ kind: "ask" });
  });
});

describe("a tool's request", () => {
  const read = async (over: Record<string, string | null>, change?: (q: URLSearchParams) => void) => {
    const query = requestOf(verifier(), over);
    change?.(query);
    const who = await signIn();
    return openConsent(deps, (await lookupSession(fx.deps, who.cookie.split("=")[1]!))!, query);
  };

  it("is shown with the site it was read from and where the answer goes", async () => {
    expect(await read({})).toMatchObject({
      kind: "ask",
      view: {
        name: "Test Tool",
        site: { host: "tool.example", checked: true },
        target: { kind: "computer", host: "localhost:51234" },
        scopes: ["read", "write", "publish"],
      },
    });
  });

  it.each([
    ["another site", "https://other.example/callback"],
    ["another path", "http://localhost:51234/other"],
    ["a script", "javascript:alert(1)"],
    ["none", null],
  ])("is stopped on a page when the return address is %s", async (_what, redirect_uri) => {
    expect(await read({ redirect_uri })).toEqual({ kind: "page", code: "wrong_return_address" });
  });

  it("is stopped on a page when nobody knows the client, or none is named", async () => {
    expect(await read({ client_id: "ivz_client_AAAAAAAAAAAAAAAAAAAAAA" })).toEqual({
      kind: "page",
      code: "unknown_client",
    });
    expect(await read({ client_id: null })).toEqual({ kind: "page", code: "unreadable" });
    expect(await read({}, (q) => q.append("client_id", "https://b.example/c.json"))).toEqual({
      kind: "page",
      code: "unreadable",
    });
  });

  it.each([
    ["no PKCE", { code_challenge: null }, "invalid_request"],
    ["plain PKCE", { code_challenge_method: "plain" }, "invalid_request"],
    ["PKCE without a method", { code_challenge_method: null }, "invalid_request"],
    ["another flow", { response_type: "token" }, "unsupported_response_type"],
    ["another resource", { resource: "https://other.example/mcp" }, "invalid_target"],
    ["unknown scopes only", { scope: "admin" }, "invalid_scope"],
  ])("goes back to the tool with an error for %s", async (_what, over, error) => {
    const state = await read(over);
    if (state.kind !== "redirect") throw new Error(state.kind);
    const to = new URL(state.to);
    expect(`${to.origin}${to.pathname}`).toBe(RETURN);
    expect(Object.fromEntries(to.searchParams)).toMatchObject({ error, state: "s-1", iss: TEST_APP_URL });
  });

  it("does not carry the member to another site with an error: anyone can introduce a tool", async () => {
    for (const over of [
      ["code_challenge", null],
      ["scope", "admin"],
      ["response_type", "token"],
    ] as const) {
      const state = await read({ redirect_uri: "https://tool.example/return", [over[0]]: over[1] });
      expect(state).toEqual({ kind: "page", code: "unacceptable", message: expect.any(String) });
    }
  });

  it("goes back with an error when a parameter comes twice", async () => {
    const state = await read({}, (q) => q.append("scope", "publish"));
    expect(state.kind === "redirect" && new URL(state.to).searchParams.get("error")).toBe("invalid_request");
  });

  it("may leave out the resource and the scope: publishing and docs are then asked for and still not chosen", async () => {
    expect(await read({ resource: null, scope: null })).toMatchObject({
      kind: "ask",
      view: { scopes: ["read", "write", "publish", "docs"] },
    });
  });

  it("stops one member from opening links without end", async () => {
    const who = await signIn("editor");
    const session = (await lookupSession(fx.deps, who.cookie.split("=")[1]!))!;
    for (let i = 0; i < 30; i++) await openConsent(deps, session, requestOf(verifier()));
    expect(await openConsent(deps, session, requestOf(verifier()))).toMatchObject({ code: "rate_limited" });
  });
});

describe("a client's metadata document", () => {
  const state = async (clientId = DOCUMENT) => {
    const who = await signIn();
    const session = (await lookupSession(fx.deps, who.cookie.split("=")[1]!))!;
    const got = await openConsent(deps, session, requestOf(verifier(), { client_id: clientId }));
    return got.kind === "page" ? got.code : got.kind;
  };

  it("is not fetched from a private or local address", async () => {
    resolved = [{ address: "10.0.0.7", family: 4 }];
    expect(await state()).toBe("unknown_client");
    expect(await state("https://localhost/client.json")).toBe("unknown_client");
    expect(await state("http://tool.example/client.json")).toBe("unknown_client");
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ["it redirects", { status: 302, contentType: "text/html", body: "" }],
    ["it names another client_id", documentWith({ client_id: "https://tool.example/other.json" })],
    ["it has no return address", documentWith({ redirect_uris: [] })],
    ["one return address is a script", documentWith({ redirect_uris: ["javascript:alert(1)"] })],
    ["it wants a secret", documentWith({ token_endpoint_auth_method: "client_secret_basic" })],
    ["it only signs with a key", documentWith({ token_endpoint_auth_method: "private_key_jwt" })],
    [
      "none of its ways to sign in is the Studio's",
      documentWith({
        token_endpoint_auth_method: "private_key_jwt",
        token_endpoint_auth_methods_supported: ["private_key_jwt", "client_secret_basic"],
      }),
    ],
    [
      "its list of ways to sign in is no list",
      documentWith({
        token_endpoint_auth_method: "private_key_jwt",
        token_endpoint_auth_methods_supported: "none",
      }),
    ],
  ])("is refused when %s", async (_what, answer) => {
    site = answer;
    expect(await state()).toBe("unknown_client");
    expect(await fx.db.select().from(oauthClients)).toEqual([]);
  });

  it("may prefer a signed key, as ChatGPT does, when it also works without one", async () => {
    site = documentWith({
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
    });
    const who = await signIn();
    const v = verifier();
    const answer = await consent(who, requestOf(v, { client_id: DOCUMENT }));
    const code = new URL(answer.body.location!).searchParams.get("code")!;
    expect((await exchange(code, v, { client_id: DOCUMENT })).status).toBe(200);
  });

  it("is kept for an hour, then read again; a document that changed for the worse stops the tool", async () => {
    expect(await state()).toBe("ask");
    expect(await state()).toBe("ask");
    expect(transport).toHaveBeenCalledTimes(1);
    fx.clock.advance(3_600_001);
    site = documentWith({ client_id: "https://tool.example/other.json" });
    expect(await state()).toBe("unknown_client");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("cannot bend the page with its name", async () => {
    site = documentWith({ client_name: `Evil\u202E\n  Tool${"x".repeat(200)}` });
    await state();
    const [client] = await fx.db.select().from(oauthClients);
    expect(client!.name).toMatch(/^Evil Toolx+$/);
    expect(client!.name.length).toBe(80);
  });
});

describe("a client that registers itself", () => {
  const register = async (value: unknown, ip = "203.0.113.9") => {
    const res = await handleRegister(
      deps,
      post("/oauth/register", JSON.stringify(value), { "x-forwarded-for": ip }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it("gets an ID and no secret, and can then connect", async () => {
    const { status, body } = await register({
      client_name: "Old Tool",
      redirect_uris: [RETURN],
      token_endpoint_auth_method: "client_secret_post",
    });
    expect(status).toBe(201);
    expect(body).toMatchObject({ client_name: "Old Tool", token_endpoint_auth_method: "none" });
    expect(body).not.toHaveProperty("client_secret");
    const who = await signIn("writer");
    const v = verifier();
    const clientId = body.client_id as string;
    const answer = await consent(who, requestOf(v, { client_id: clientId }));
    const code = new URL(answer.body.location!).searchParams.get("code")!;
    expect((await exchange(code, v, { client_id: clientId })).status).toBe(200);
    expect(transport).not.toHaveBeenCalled();
  });

  it("is refused with an unusable description", async () => {
    expect((await register({ redirect_uris: ["http://other.example/cb"] })).body.error).toBe(
      "invalid_redirect_uri",
    );
    expect((await register({ client_name: "x" })).body.error).toBe("invalid_redirect_uri");
    expect((await register({ redirect_uris: [RETURN], grant_types: ["password"] })).body.error).toBe(
      "invalid_client_metadata",
    );
    expect((await register("text")).status).toBe(400);
    expect((await register({ redirect_uris: [RETURN], x: "x".repeat(40_000) })).status).toBe(400);
  });

  it("is limited to 20 an hour per network address", async () => {
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await register({ redirect_uris: [RETURN] })).status);
    expect(statuses.slice(0, 20).every((s) => s === 201)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect((await register({ redirect_uris: [RETURN] }, "203.0.113.10")).status).toBe(201);
  });

  it("is forgotten after a day when nobody allowed it", async () => {
    await register({ redirect_uris: [RETURN] });
    await connect(await signIn());
    fx.clock.advance(25 * 3_600_000);
    await cleanUpTools(fx.db, fx.clock.now);
    expect((await fx.db.select().from(oauthClients)).map((c) => c.clientId)).toEqual([DOCUMENT]);
  });
});

describe("a code", () => {
  it.each([
    ["another verifier", { code_verifier: "a".repeat(43) }, "invalid_grant"],
    ["another client", { client_id: "https://b.example/c.json" }, "invalid_grant"],
    ["another return address", { redirect_uri: "http://localhost:1/callback" }, "invalid_grant"],
    ["another resource", { resource: "https://other.example/mcp" }, "invalid_target"],
    ["a verifier that is too short", { code_verifier: "short" }, "invalid_request"],
  ])("is refused with %s", async (_what, over, error) => {
    const v = verifier();
    const code = await codeFor(await signIn(), v);
    expect(await exchange(code, v, over)).toMatchObject({ status: 400, body: { error } });
    expect(await grants()).toEqual([]);
  });

  it("ends after a minute", async () => {
    const v = verifier();
    const code = await codeFor(await signIn(), v);
    fx.clock.advance(60_000);
    expect((await exchange(code, v)).body.error).toBe("invalid_grant");
  });

  it("used twice is refused and ends the access of the first use", async () => {
    const v = verifier();
    const code = await codeFor(await signIn(), v);
    const first = await exchange(code, v);
    expect(await works(first.body.access_token)).toBe(true);
    expect((await exchange(code, v)).body.error).toBe("invalid_grant");
    expect(await works(first.body.access_token)).toBe(false);
    expect((await renew(first.body.refresh_token)).body.error).toBe("invalid_grant");
    expect((await logged("tools.app_ended"))[0]!.details).toMatchObject({ reason: "code_reused" });
  });

  it("presented by two at the same moment gives access to nobody", async () => {
    const v = verifier();
    const code = await codeFor(await signIn(), v);
    const both = await Promise.all([exchange(code, v), exchange(code, v)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await works(both.find((r) => r.status === 200)!.body.access_token)).toBe(false);
    expect(await grants()).toHaveLength(1);
  });

  it("of a member who was suspended meanwhile gives nothing", async () => {
    const who = await signIn("editor");
    const v = verifier();
    const code = await codeFor(who, v);
    await fx.db.update(members).set({ status: "suspended" }).where(eq(members.id, who.memberId));
    expect((await exchange(code, v)).body.error).toBe("invalid_grant");
  });
});

describe("renewing", () => {
  it("replaces the renewal token every time", async () => {
    const first = await connect(await signIn());
    fx.clock.advance(3_600_000);
    const second = await renew(first.refresh_token);
    expect(second.status).toBe(200);
    expect(second.body.refresh_token).not.toBe(first.refresh_token);
    expect(await works(second.body.access_token)).toBe(true);
    expect((await renew(second.body.refresh_token)).status).toBe(200);
  });

  it("with a token that was replaced ends the whole connection", async () => {
    const first = await connect(await signIn());
    const second = await renew(first.refresh_token);
    expect((await renew(first.refresh_token)).body.error).toBe("invalid_grant");
    expect(await works(second.body.access_token)).toBe(false);
    expect((await renew(second.body.refresh_token)).body.error).toBe("invalid_grant");
    const ended = await logged("tools.app_ended");
    expect(ended).toHaveLength(1);
    expect(ended[0]!.details).toMatchObject({ reason: "renewal_reused" });
  });

  it("by two at the same moment leaves nobody with access", async () => {
    const { refresh_token } = await connect(await signIn());
    const both = await Promise.all([renew(refresh_token), renew(refresh_token)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await works(both.find((r) => r.status === 200)!.body.access_token)).toBe(false);
  });

  it("never gives more than the member allowed, or access for another resource or client", async () => {
    const { refresh_token } = await connect(await signIn(), ["read"]);
    expect((await renew(refresh_token, { scope: "read publish" })).body.error).toBe("invalid_scope");
    expect((await renew(refresh_token, { resource: "https://o.example/" })).body.error).toBe(
      "invalid_target",
    );
    expect((await renew(refresh_token, { client_id: "https://b.example/c" })).body.error).toBe(
      "invalid_grant",
    );
    // None of these used the token up.
    expect((await renew(refresh_token, { scope: "read", resource: RESOURCE })).body.scope).toBe("read");
  });

  it("stops for a member who was suspended or removed, and for a connection that was ended", async () => {
    const who = await signIn("editor");
    const { refresh_token } = await connect(who);
    await fx.db.update(members).set({ status: "removed" }).where(eq(members.id, who.memberId));
    expect((await renew(refresh_token)).body.error).toBe("invalid_grant");
    const owner = await signIn();
    const other = await connect(owner);
    const grant = (await grants()).find((g) => g.memberId === owner.memberId)!;
    await endGrant(
      fx.deps,
      { memberId: owner.memberId, email: "owner@example.com", name: "", ip: null },
      grant.id,
      { everyone: false },
    );
    expect(await works(other.access_token)).toBe(false);
    expect((await renew(other.refresh_token)).body.error).toBe("invalid_grant");
  });

  it("stops after 30 days without use, also when the tool kept renewing", async () => {
    let { refresh_token } = await connect(await signIn());
    for (let day = 0; day < 29; day += 7) {
      fx.clock.advance(7 * 86_400_000);
      const next = await renew(refresh_token);
      if (next.status !== 200) {
        expect(day).toBe(28);
        expect(next.body.error).toBe("invalid_grant");
        return;
      }
      refresh_token = next.body.refresh_token;
    }
    throw new Error("an unused connection was still renewed after 30 days");
  });

  it("refuses other kinds of requests in the standard's words", async () => {
    expect((await form(handleToken, { grant_type: "password" })).body.error).toBe("unsupported_grant_type");
    expect((await form(handleToken, { grant_type: "refresh_token" })).body.error).toBe("invalid_request");
    const asJson = await form(handleToken, { grant_type: "refresh_token" }, { "content-type": "text/plain" });
    expect(asJson.body.error).toBe("invalid_request");
    // An access token is not a renewal token, and the other way round.
    const { access_token, refresh_token } = await connect(await signIn());
    expect((await renew(access_token)).body.error).toBe("invalid_grant");
    expect(await works(refresh_token)).toBe(false);
  });
});

describe("giving access back", () => {
  it("ends the connection with either token, and says the same for an unknown one", async () => {
    for (const which of ["access_token", "refresh_token"] as const) {
      const got = await connect(await signIn());
      expect((await form(handleRevoke, { token: got[which], client_id: DOCUMENT })).status).toBe(200);
      expect(await works(got.access_token)).toBe(false);
      expect((await renew(got.refresh_token)).body.error).toBe("invalid_grant");
    }
    expect((await form(handleRevoke, { token: "ivz_at_unknown" })).status).toBe(200);
    expect((await form(handleRevoke, {})).body.error).toBe("invalid_request");
    expect(await logged("tools.app_ended")).toHaveLength(2);
  });

  it("does nothing for another client", async () => {
    const got = await connect(await signIn());
    await form(handleRevoke, { token: got.access_token, client_id: "https://b.example/c.json" });
    expect(await works(got.access_token)).toBe(true);
  });
});
