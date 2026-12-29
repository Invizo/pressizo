import { eq } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildSessionCookie } from "../auth/cookie";
import { csrfTokenFor } from "../auth/csrf";
import { createSession, lookupSession } from "../auth/sessions";
import {
  activityLog,
  apps,
  members,
  oauthClients,
  oauthGrants,
  rateLimitCounters,
  roles,
  toolConnections,
} from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { removeMember } from "../team/members";
import { createAuthFixture, TEST_APP_URL, type AuthFixture } from "../testing/auth-fixture";
import { mayConnectTools, readToolSettings, setToolSettings, type ToolSettings } from "./access";
import { CODE, newCode } from "./code";
import {
  changeConnection,
  CONNECTION_MESSAGES,
  createConnections,
  endConnection,
  listConnections,
  MAX_PER_MEMBER,
  type ConnectionChange,
} from "./connections";
import { listGrants } from "./grants";
import { guardTool, mayRun, type OperationRule } from "./guard";
import { handleConsent, openConsent } from "./oauth/consent";
import { handleToken } from "./oauth/http";

const RETURN = "http://127.0.0.1:51234/callback";
const DAY = 86_400_000;
const VALID = { name: "Claude", scopes: ["read", "write"], days: null, apps: null };
const WRITE: OperationRule = { name: "create_post", scope: "write", permissions: ["blog.write"] };
const PUBLISH: OperationRule = { name: "show_post", scope: "publish", permissions: ["blog.publish"] };

type Person = { id: string; session: GuardSession; cookie: string; csrf: string; token: string };
let fx: AuthFixture;
let owner: Person;
let admin: Person;
let editor: Person;
let writer: Person;
let logStart = new Set<unknown>();

async function person(role: string, name: string, appScope: string[] | null = null): Promise<Person> {
  let id = fx.ownerId;
  if (role !== "owner") id = await fx.addMember(`${name.toLowerCase()}@example.com`);
  const [row] = await fx.db.select().from(roles).where(eq(roles.builtInKey, role));
  await fx.db.update(members).set({ roleId: row!.id, name, appScope }).where(eq(members.id, id));
  const { token, session } = await createSession(fx.deps, { memberId: id });
  return {
    id,
    token,
    session: {
      member: { id, name, email: `${name.toLowerCase()}@example.com`, appScope },
      role: { id: row!.id, key: role, name: row!.name, permissions: row!.permissions },
    },
    cookie: buildSessionCookie(token, { appUrl: TEST_APP_URL }).split(";")[0]!,
    csrf: csrfTokenFor(session.csrfSecret),
  };
}

beforeAll(async () => {
  fx = await createAuthFixture();
  owner = await person("owner", "Olive");
  admin = await person("admin", "Adam");
  editor = await person("editor", "Edda");
  writer = await person("writer", "Willa");
  await fx.db.insert(apps).values([
    { slug: "shop", name: "Shop" },
    { slug: "notes", name: "Notes" },
  ]);
  await fx.db.insert(oauthClients).values({
    clientId: "ivz_client_AAAAAAAAAAAAAAAAAAAAAA",
    kind: "registered",
    name: "Test Tool",
    redirectUris: [RETURN],
  });
});
afterAll(() => fx.close());

const set = (change: Partial<ToolSettings>) =>
  setToolSettings(
    fx.db,
    { memberId: owner.id, email: "olive@example.com", name: "Olive", ip: null },
    { access: "owners", readOnly: false, publishing: true, ...change },
  );
const START = new Date("2027-01-10T09:00:00.000Z");
beforeEach(async () => {
  fx.clock.now = START;
  await fx.db.delete(oauthGrants);
  await fx.db.delete(toolConnections);
  await fx.db.delete(rateLimitCounters);
  await set({});
  logStart = new Set((await fx.db.select().from(activityLog)).map((r) => r.id));
});
const logged = async (action: string) =>
  (await fx.db.select().from(activityLog)).filter((r) => r.action === action && !logStart.has(r.id));

const actor = (who: Person) => ({ session: who.session, ip: null });
const create = async (by: Person, people: Person[], over: Record<string, unknown> = {}) =>
  createConnections(
    fx.deps,
    actor(by),
    await readToolSettings(fx.db),
    people.map((p) => p.id),
    { ...VALID, ...over },
  );
/** One connection, made by a manager unless told otherwise. */
async function given(to: Person, over: Record<string, unknown> = {}, by = owner) {
  const result = await create(by, [to], over);
  if (!result.ok) throw new Error(result.message);
  return result.made[0]!;
}
const change = async (by: Person, id: string, input: ConnectionChange) =>
  changeConnection(fx.deps, actor(by), await readToolSettings(fx.db), id, input);
const end = async (by: Person, id: string) =>
  endConnection(fx.deps, actor(by), await readToolSettings(fx.db), id);

const verifier = () => randomBytes(32).toString("base64url");
const query = (code: string | null, v = verifier(), over: Record<string, string> = {}) =>
  new URLSearchParams({
    response_type: "code",
    client_id: "ivz_client_AAAAAAAAAAAAAAAAAAAAAA",
    redirect_uri: RETURN,
    scope: "read write publish",
    code_challenge: createHash("sha256").update(v).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${TEST_APP_URL}/mcp${code ? `/${code}` : ""}`,
    ...over,
  });
const open = async (who: Person, code: string | null) =>
  openConsent(fx.deps, (await lookupSession(fx.deps, who.token))!, query(code));
async function allow(who: Person, q: URLSearchParams, scopes: string[]) {
  const res = await handleConsent(
    fx.deps,
    new Request(`${TEST_APP_URL}/api/oauth/consent`, {
      method: "POST",
      headers: { cookie: who.cookie, origin: TEST_APP_URL, "x-csrf-token": who.csrf },
      body: JSON.stringify({ query: q.toString(), allow: true, scopes }),
    }),
  );
  return { status: res.status, body: (await res.json()) as { location?: string; error?: string } };
}
const token = async (fields: Record<string, string>) => {
  const res = await handleToken(
    fx.deps,
    new Request(`${TEST_APP_URL}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: "ivz_client_AAAAAAAAAAAAAAAAAAAAAA", ...fields }).toString(),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, string> };
};
/** The whole way of a tool: sign in with the code of a connection and get access. */
async function signIn(who: Person, code: string | null, scopes = ["read", "write", "publish"]) {
  const v = verifier();
  const q = query(code, v);
  const { body } = await allow(who, q, scopes);
  if (!body.location) throw new Error(body.error);
  const got = await token({
    grant_type: "authorization_code",
    redirect_uri: RETURN,
    code: new URL(body.location).searchParams.get("code")!,
    code_verifier: v,
    resource: q.get("resource")!,
  });
  if (got.status !== 200) throw new Error(got.body.error);
  return got.body as { access_token: string; refresh_token: string; scope: string };
}
const call = async (access: string, code: string | null, kind: "mcp" | "api" = "mcp") => {
  const path = kind === "api" ? "/api/v1/me" : `/mcp${code ? `/${code}` : ""}`;
  const request = new Request(`${TEST_APP_URL}${path}`, { headers: { authorization: `Bearer ${access}` } });
  const out = await guardTool(fx.deps, request, kind, code);
  return out.ok ? out.caller : out.refusal;
};

describe("creating connections", () => {
  it("gives every person a code of their own and logs who got one, without the code", async () => {
    const result = await create(owner, [writer, editor, owner]);
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.made.map((m) => m.memberId)).toEqual([writer.id, editor.id, owner.id]);
    const codes = result.made.map((m) => m.code);
    expect(new Set(codes).size).toBe(3);
    for (const code of codes) expect(code).toMatch(CODE);
    const entries = await logged("tools.connection_created");
    expect(entries.map((e) => (e.details as { member?: string }).member).sort()).toEqual([
      "Edda",
      "Willa",
      undefined,
    ]);
    expect(JSON.stringify(entries)).not.toContain(codes[0]);
  });

  it("makes codes that are easy to read and never the same", () => {
    const codes = Array.from({ length: 500 }, newCode);
    expect(new Set(codes).size).toBe(500);
    for (const code of codes) expect(code).toMatch(CODE);
    for (const wrong of ["", "short", "A".repeat(16), "../../etc/passwd", "l".repeat(16), "a".repeat(17)])
      expect(wrong).not.toMatch(CODE);
  });

  it("needs the permission for somebody else, and makes all of them or none", async () => {
    await set({ access: "everyone" });
    expect(await create(editor, [writer])).toMatchObject({ ok: false, status: 403 });
    expect(await create(editor, [editor, writer])).toMatchObject({ ok: false, status: 403 });
    expect(await create(admin, [writer])).toMatchObject({ ok: true });
    const suspended = await fx.addMember("away@example.com", "suspended");
    const away = { ...writer, id: suspended };
    expect(await create(owner, [editor, away])).toMatchObject({ status: 400, field: "members" });
    expect((await listConnections(fx.deps, null)).map((c) => c.member.name)).toEqual(["Willa"]);
  });

  it("leaves an Owner's connections to Owners", async () => {
    expect(await create(admin, [owner])).toMatchObject({
      status: 403,
      message: CONNECTION_MESSAGES.ownersOnly,
    });
    const { id } = await given(owner);
    for (const refused of [await change(admin, id, { paused: true }), await end(admin, id)])
      expect(refused).toMatchObject({ status: 403, message: CONNECTION_MESSAGES.ownersOnly });
    expect(await end(writer, id)).toMatchObject({ status: 404 });
  });

  it("follows the setting for one's own, also for someone who manages the others'", async () => {
    expect(await create(admin, [admin])).toMatchObject({ status: 403, message: CONNECTION_MESSAGES.notOwn });
    await set({ access: "chosen", roles: [admin.session.role.id], members: [writer.id] });
    expect(await create(admin, [admin])).toMatchObject({ ok: true });
    expect(await create(writer, [writer])).toMatchObject({ ok: true });
    expect(await create(editor, [editor])).toMatchObject({ status: 403 });
  });

  it.each([
    ["name", { name: "  " }],
    ["name", { name: "x".repeat(61) }],
    ["scopes", { scopes: ["admin"] }],
    ["days", { days: 400 }],
    ["apps", { apps: [] }],
    ["apps", { apps: ["unknown"] }],
  ])("says which field is wrong: %s", async (field, over) => {
    expect(await create(owner, [writer], over)).toMatchObject({ status: 400, field });
  });

  it("stops at a sensible number per person and per request", async () => {
    for (let i = 0; i < MAX_PER_MEMBER; i++) await given(writer);
    expect(await create(owner, [editor, writer])).toMatchObject({ status: 409, field: "members" });
    const many = Array.from({ length: 101 }, () => ({ ...writer, id: crypto.randomUUID() }));
    expect(await create(owner, many)).toMatchObject({ status: 400, field: "members" });
    expect(await create(owner, [])).toMatchObject({ status: 400, field: "members" });
  });
});

describe("who may create their own connection", () => {
  it("can be chosen by role and by person; Owners always may", async () => {
    await set({ access: "chosen", roles: [editor.session.role.id], members: [] });
    const settings = await readToolSettings(fx.db);
    expect([owner, admin, editor, writer].map((p) => mayConnectTools(settings, p.session))).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it("is refused without anybody chosen or with something that is no ID, and nothing changes", async () => {
    for (const wrong of [
      {},
      { roles: [], members: [] },
      { roles: ["editor"], members: [] },
      { roles: "x", members: [] },
    ])
      expect(
        await setToolSettings(
          fx.db,
          { memberId: owner.id, email: "", name: "", ip: null },
          { access: "chosen", readOnly: false, publishing: true, ...wrong },
        ),
      ).toMatchObject({ ok: false, status: 400 });
    expect((await readToolSettings(fx.db)).access).toBe("owners");
  });
});

describe("signing in with a connection", () => {
  it("works for its own member only, and says nothing about whose it is", async () => {
    const { code } = await given(writer);
    expect(await open(writer, code)).toMatchObject({
      kind: "ask",
      view: { scopes: ["read", "write"], connection: { name: "Claude", apps: null } },
    });
    const other = await open(owner, code);
    const unknown = await open(owner, newCode());
    expect(other).toMatchObject({ kind: "blocked", code: "connection_not_yours" });
    expect(unknown).toEqual(other);
    const sent = await allow(owner, query(code), ["read"]);
    expect([sent.status, sent.body.error]).toEqual([403, "connection_not_yours"]);
  });

  it("offers no more than the connection may do, whatever the browser sends", async () => {
    const { code } = await given(writer, { scopes: ["read"] });
    expect((await signIn(writer, code, ["read", "write", "publish"])).scope).toBe("read");
  });

  it("works for a member who may not create their own, but not at the address without a code", async () => {
    const { code } = await given(writer);
    const { access_token } = await signIn(writer, code);
    expect(await call(access_token, code)).toMatchObject({ session: { member: { id: writer.id } } });
    expect(await open(writer, null)).toMatchObject({ kind: "blocked", code: "tools_owners_only" });
  });

  it("gives access that is good at its own address only", async () => {
    await set({ access: "everyone" });
    const first = await given(writer);
    const second = await given(writer);
    const { access_token } = await signIn(writer, first.code);
    expect(await call(access_token, first.code)).toHaveProperty("session");
    for (const elsewhere of [second.code, null])
      expect(await call(access_token, elsewhere)).toMatchObject({ status: 401 });
    expect(await call(access_token, null, "api")).toHaveProperty("session");
    const plain = await signIn(writer, null);
    expect(await call(plain.access_token, first.code)).toMatchObject({ status: 401 });
    expect(await call(plain.access_token, null)).toHaveProperty("session");
  });

  it("renews for the same address only", async () => {
    const { code } = await given(writer);
    const { refresh_token } = await signIn(writer, code);
    const renew = (resource: string) => token({ grant_type: "refresh_token", refresh_token, resource });
    expect((await renew(`${TEST_APP_URL}/mcp`)).body.error).toBe("invalid_target");
    expect((await renew(`${TEST_APP_URL}/mcp/${newCode()}`)).body.error).toBe("invalid_target");
    expect((await renew(`${TEST_APP_URL}/mcp/${code}`)).status).toBe(200);
  });

  it("refuses a code that was allowed before the connection ended", async () => {
    const { id, code } = await given(writer);
    const v = verifier();
    const { body } = await allow(writer, query(code, v), ["read"]);
    await end(owner, id);
    const got = await token({
      grant_type: "authorization_code",
      redirect_uri: RETURN,
      code: new URL(body.location!).searchParams.get("code")!,
      code_verifier: v,
    });
    expect([got.status, got.body.error]).toEqual([403, "access_denied"]);
    expect(await fx.db.select().from(oauthGrants)).toEqual([]);
  });
});

describe("limits on every call", () => {
  it("fewer scopes count at once; more need the member's word first", async () => {
    const { id, code } = await given(editor, { scopes: ["read", "write"] });
    const { access_token } = await signIn(editor, code);
    const may = async (rule: OperationRule) =>
      mayRun((await call(access_token, code)) as never, rule)?.code ?? "ok";
    expect([await may(WRITE), await may(PUBLISH)]).toEqual(["ok", "insufficient_scope"]);
    await change(owner, id, { scopes: ["read"] });
    expect(await may(WRITE)).toBe("insufficient_scope");
    await change(owner, id, { scopes: ["read", "write", "publish"] });
    expect([await may(WRITE), await may(PUBLISH)]).toEqual(["ok", "insufficient_scope"]);
    const again = await signIn(editor, code);
    expect(mayRun((await call(again.access_token, code)) as never, PUBLISH)).toBeNull();
  });

  it("the member can give more to a tool that is signed in, on the page where they change the connection", async () => {
    const { id, code } = await given(owner, { scopes: ["read", "write"] });
    const first = await signIn(owner, code);
    const DOCS = { name: "list_docs", scope: "read", data: "docs", permissions: ["marketing.docs"] } as const;
    const may = async (rule: OperationRule) =>
      mayRun((await call(first.access_token, code)) as never, rule)?.code ?? "ok";
    expect(await may(DOCS)).toBe("insufficient_scope");
    // Only what is named is given: publishing is on for the connection, and the tool still has to ask for it.
    const wider = { scopes: ["read", "write", "publish", "docs"], signedIn: ["docs"] };
    expect(await change(owner, id, wider)).toEqual({ ok: true });
    expect([await may(DOCS), await may(PUBLISH)]).toEqual(["ok", "insufficient_scope"]);
    const [entry, ...more] = await logged("tools.app_given_more");
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      targetLabel: "Test Tool",
      details: { scopes: ["docs"], connection: "Claude" },
    });
    // It stays after the tool renews its access, and giving the same again changes and logs nothing.
    const renewed = await token({
      grant_type: "refresh_token",
      refresh_token: first.refresh_token,
      resource: `${TEST_APP_URL}/mcp/${code}`,
    });
    expect(renewed.body.scope).toBe("read write docs");
    expect(await change(owner, id, { signedIn: ["docs"] })).toEqual({ ok: true });
    expect(await logged("tools.app_given_more")).toHaveLength(1);
  });

  it("nobody gives more to the tools of somebody else, nor more than the connection may do", async () => {
    const { id, code } = await given(editor, { scopes: ["read"] });
    const { access_token } = await signIn(editor, code, ["read"]);
    expect(await change(owner, id, { scopes: ["read", "write"], signedIn: ["write"] })).toMatchObject({
      status: 403,
      message: CONNECTION_MESSAGES.onlySelf,
    });
    // Nothing of a refused change stays.
    expect((await listConnections(fx.deps, editor.id))[0]!.scopes).toEqual(["read"]);
    expect(mayRun((await call(access_token, code)) as never, WRITE)?.code).toBe("insufficient_scope");

    const own = await given(owner, { scopes: ["read"] });
    const mine = await signIn(owner, own.code, ["read"]);
    for (const signedIn of [["write"], ["everything"], "write"])
      expect(await change(owner, own.id, { signedIn })).toMatchObject({ status: 400, field: "scopes" });
    expect(mayRun((await call(mine.access_token, own.code)) as never, WRITE)?.code).toBe(
      "insufficient_scope",
    );
  });

  it("a member who may not change their connection cannot give its tools more", async () => {
    const { id, code } = await given(editor, { scopes: ["read", "write"] });
    const { access_token } = await signIn(editor, code, ["read"]);
    expect(await change(editor, id, { signedIn: ["write"] })).toMatchObject({ status: 403 });
    expect(mayRun((await call(access_token, code)) as never, WRITE)?.code).toBe("insufficient_scope");
  });

  it("a tool whose access has ended gets nothing", async () => {
    const { id, code } = await given(owner, { scopes: ["read", "write"] });
    await signIn(owner, code, ["read"]);
    await fx.db.update(oauthGrants).set({ endedAt: START, endedReason: "member" });
    expect(await change(owner, id, { signedIn: ["write"] })).toEqual({ ok: true });
    expect((await fx.db.select().from(oauthGrants))[0]!.scopes).toEqual(["read"]);
    expect(await logged("tools.app_given_more")).toEqual([]);
  });

  it("keeps the member's role and apps, and narrows the apps", async () => {
    const limited = await person("editor", "Lena", ["shop"]);
    const { code } = await given(limited, { apps: ["shop", "notes"], scopes: ["read", "write", "publish"] });
    const caller = (await call((await signIn(limited, code)).access_token, code)) as {
      session: GuardSession;
    };
    expect(caller.session.member.appScope).toEqual(["shop"]);
    const { code: ownersCode } = await given(owner, { apps: ["notes"] });
    const mine = (await call((await signIn(owner, ownersCode)).access_token, ownersCode)) as {
      session: GuardSession;
    };
    expect(mine.session.member.appScope).toEqual(["notes"]);
    expect(mine.session.role.permissions).not.toContain("workspace.tools");
  });

  it("paused: 403 with the reason, the sign-in stays, and it works again after resuming", async () => {
    const { id, code } = await given(writer);
    const got = await signIn(writer, code);
    await change(owner, id, { paused: true });
    expect(await call(got.access_token, code)).toMatchObject({ status: 403, code: "connection_paused" });
    expect(await open(writer, code)).toMatchObject({ kind: "blocked", code: "connection_paused" });
    const renewed = await token({ grant_type: "refresh_token", refresh_token: got.refresh_token });
    expect(renewed.status).toBe(200);
    await change(owner, id, { paused: false });
    expect(await call(renewed.body.access_token!, code)).toHaveProperty("session");
    expect([
      (await logged("tools.connection_paused")).length,
      (await logged("tools.connection_resumed")).length,
    ]).toEqual([1, 1]);
  });

  it("ends on its date, and can be extended", async () => {
    const { id, code } = await given(writer, { days: 1 });
    const { access_token } = await signIn(writer, code);
    fx.clock.advance(2 * DAY);
    await fx.db.execute(`update oauth_tokens set expires_at = '2030-01-01'`);
    expect(await call(access_token, code)).toMatchObject({ status: 401 });
    expect(await open(writer, code)).toMatchObject({ kind: "blocked" });
    expect((await listConnections(fx.deps, null))[0]!.state).toBe("ended");
    await change(owner, id, { days: 30 });
    expect(await call(access_token, code)).toHaveProperty("session");
  });

  it("ending stops its tools at once, and only its own", async () => {
    const first = await given(writer);
    const second = await given(writer);
    const [a, b] = [await signIn(writer, first.code), await signIn(writer, second.code)];
    expect(await end(admin, first.id)).toEqual({ ok: true });
    expect(await call(a.access_token, first.code)).toMatchObject({ status: 401 });
    expect(await call(b.access_token, second.code)).toHaveProperty("session");
    expect((await token({ grant_type: "refresh_token", refresh_token: a.refresh_token })).status).not.toBe(
      200,
    );
    expect((await listConnections(fx.deps, null)).map((c) => c.id)).toEqual([second.id]);
    const [entry] = await logged("tools.connection_ended");
    expect(entry).toMatchObject({ memberId: admin.id, details: { member: "Willa" } });
  });

  it("Nobody stops a connection that somebody else made too; Owners only stops just the self-made ones", async () => {
    await set({ access: "everyone" });
    const made = await given(writer, {}, writer);
    const got = await given(writer);
    const [own, theirs] = [await signIn(writer, made.code), await signIn(writer, got.code)];
    await set({ access: "owners" });
    expect(await call(own.access_token, made.code)).toMatchObject({ status: 403, code: "tools_owners_only" });
    expect(await call(theirs.access_token, got.code)).toHaveProperty("session");
    await set({ access: "chosen", roles: [editor.session.role.id], members: [] });
    expect(await call(own.access_token, made.code)).toMatchObject({ status: 403, code: "tools_not_chosen" });
    await set({ access: "off" });
    expect(await call(theirs.access_token, got.code)).toMatchObject({ status: 403, code: "tools_off" });
  });

  it("removing the member ends their connections for good", async () => {
    const leaving = await person("writer", "Lars");
    const { code } = await given(leaving);
    const { access_token } = await signIn(leaving, code);
    await removeMember(
      fx.deps,
      { ...actorOf(owner), roleKey: "owner", permissions: owner.session.role.permissions },
      leaving.id,
    );
    expect(await call(access_token, code)).toMatchObject({ status: 401 });
    expect(await listConnections(fx.deps, leaving.id)).toEqual([]);
  });
});
const actorOf = (who: Person) => ({
  memberId: who.id,
  email: who.session.member.email,
  name: who.session.member.name,
});

describe("changing a connection", () => {
  it("a member changes what they made, but not what somebody else decided; ending always works", async () => {
    await set({ access: "everyone" });
    const own = await given(writer, {}, writer);
    expect(await change(writer, own.id, { scopes: ["read"] })).toEqual({ ok: true });
    expect(await change(owner, own.id, { paused: true })).toEqual({ ok: true });
    expect(await change(writer, own.id, { paused: false })).toMatchObject({
      status: 403,
      message: CONNECTION_MESSAGES.decided,
    });
    const got = await given(writer);
    expect(await change(writer, got.id, { scopes: ["publish"] })).toMatchObject({ status: 403 });
    expect(await end(writer, got.id)).toEqual({ ok: true });
    expect(await end(writer, own.id)).toEqual({ ok: true });
    expect(await change(editor, own.id, { name: "Mine" })).toMatchObject({ status: 404 });
  });

  it("a manager cannot widen their own when somebody else made it", async () => {
    const { id } = await given(admin, { scopes: ["read"] });
    expect(await change(admin, id, { scopes: ["read", "publish"] })).toMatchObject({ status: 403 });
    expect(await end(admin, id)).toEqual({ ok: true });
  });

  it("logs what changed, and nothing when nothing did", async () => {
    const { id } = await given(writer);
    await change(owner, id, { name: "Claude", scopes: ["write", "read"] });
    expect(await logged("tools.connection_changed")).toEqual([]);
    await change(owner, id, { name: "Laptop", apps: ["shop"] });
    const [entry] = await logged("tools.connection_changed");
    expect(entry!.details).toMatchObject({
      before: { name: "Claude", apps: null },
      after: { name: "Laptop", apps: ["shop"] },
      member: "Willa",
    });
  });
});

describe("the list", () => {
  it("shows a member their own and a manager everyone's, with who made them and what uses them", async () => {
    const { code } = await given(writer);
    await given(editor);
    await signIn(writer, code);
    expect((await listConnections(fx.deps, writer.id)).map((c) => c.member.name)).toEqual(["Willa"]);
    const all = await listConnections(fx.deps, null);
    expect(all).toHaveLength(2);
    expect(all.find((c) => c.code === code)).toMatchObject({
      name: "Claude",
      state: "on",
      madeBy: "Olive",
      clients: [{ name: "Test Tool", scopes: ["read", "write"] }],
      member: { roleName: "Writer", isOwner: false },
    });
    // An app that uses a connection is listed with it and not a second time on its own.
    expect(await listGrants(fx.deps, null)).toEqual([]);
  });
});
