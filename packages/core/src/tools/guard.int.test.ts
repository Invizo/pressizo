import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../auth/sessions";
import {
  accessTokens,
  activityLog,
  members,
  oauthClients,
  oauthGrants,
  oauthTokens,
  rateLimitCounters,
  roles,
  settings,
} from "../db/schema";
import { record } from "../activity/record";
import { removeMember } from "../team/members";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { readToolSettings, setToolSettings, TOOLS_OFF, type ToolSettings } from "./access";
import { cleanUpTools } from "./cleanup";
import { endGrant, hashAppToken, listGrants } from "./grants";
import { admitCall, guardTool, mayRun, type OperationRule } from "./guard";
import type { ToolScope } from "./scopes";
import { createAccessToken, listAccessTokens, revokeAccessToken } from "./tokens";

let fx: AuthFixture;
let writerId: string;
let adminId: string;
const DAY = 86_400_000;
const owner = () => ({ memberId: fx.ownerId, email: "owner@example.com", name: "Olive Owner", ip: null });

async function member(email: string, role: string, appScope: string[] | null = null): Promise<string> {
  const id = await fx.addMember(email);
  const [row] = await fx.db.select().from(roles).where(eq(roles.builtInKey, role));
  await fx.db.update(members).set({ roleId: row!.id, appScope, name: role }).where(eq(members.id, id));
  return id;
}
const set = (change: Partial<ToolSettings>) =>
  setToolSettings(fx.db, owner(), { access: "everyone", readOnly: false, publishing: true, ...change });

async function token(
  memberId = fx.ownerId,
  scopes: ToolScope[] = ["read", "write", "publish"],
  apps?: string[],
) {
  const made = await createAccessToken(
    fx.deps,
    { memberId, email: "m@example.com", name: "M", ip: null, appScope: null },
    { name: "Build script", scopes, days: 30, apps: apps ?? null },
  );
  if (!made.ok) throw new Error(made.message);
  return { token: made.token, id: made.view.id };
}
const request = (bearer: string | null, url = "/api/v1/posts", headers: Record<string, string> = {}) =>
  new Request(`${fx.deps.appUrl}${url}`, {
    headers: {
      "x-forwarded-for": "203.0.113.7",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...headers,
    },
  });
const enter = async (bearer: string | null, url?: string, headers?: Record<string, string>) => {
  const out = await guardTool(fx.deps, request(bearer, url, headers), "api");
  return out.ok ? out.caller : out.refusal;
};
const caller = async (bearer: string) => {
  const out = await guardTool(fx.deps, request(bearer), "mcp");
  if (!out.ok) throw new Error(out.refusal.code);
  return out.caller;
};
const log = async (action: string) =>
  fx.db.select().from(activityLog).where(eq(activityLog.action, action)).orderBy(activityLog.id);

const READ: OperationRule = { name: "list_posts", scope: "read", permissions: ["blog.view"] };
const WRITE: OperationRule = { name: "create_post", scope: "write", permissions: ["blog.write"] };
const PUBLISH: OperationRule = { name: "show_post", scope: "publish", permissions: ["blog.publish"] };
const READ_DOC: OperationRule = {
  name: "get_doc",
  scope: "read",
  data: "docs",
  permissions: ["marketing.docs"],
};
const WRITE_DOC: OperationRule = { ...READ_DOC, name: "create_doc", scope: "write" };

beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.update(members).set({ name: "Olive Owner" }).where(eq(members.id, fx.ownerId));
  writerId = await member("writer@example.com", "writer");
  adminId = await member("admin@example.com", "admin");
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(accessTokens);
  await fx.db.delete(oauthClients);
  await fx.db.delete(rateLimitCounters);
  await set({});
});

describe("the workspace settings for tools", () => {
  it("are off in a fresh Studio and when the stored value cannot be read", async () => {
    await fx.db.delete(settings);
    expect(await readToolSettings(fx.db)).toEqual(TOOLS_OFF);
    for (const value of [
      "everyone",
      { access: "all", readOnly: false, publishing: false },
      { access: "everyone" },
    ]) {
      await fx.db
        .insert(settings)
        .values({ key: "tools.access", value })
        .onConflictDoUpdate({ target: settings.key, set: { value } });
      expect(await readToolSettings(fx.db)).toEqual(TOOLS_OFF);
    }
  });

  it("refuse every call while they are off, also one with a good token, and say who can change it", async () => {
    const t = await token();
    await set({ access: "off" });
    expect(await enter(t.token)).toMatchObject({
      status: 403,
      code: "tools_off",
      message: expect.stringContaining("An Owner can turn them on"),
    });
    expect(await enter(null)).toMatchObject({ status: 403, code: "tools_off" });
  });

  it("apply to the next call: Owners only shuts an Editor's tool out, everyone lets it back in", async () => {
    const t = await token(writerId);
    expect(await enter(t.token)).toHaveProperty("session");
    await set({ access: "owners" });
    expect(await enter(t.token)).toMatchObject({ status: 403, code: "tools_owners_only" });
    expect(await enter((await token(adminId)).token)).toMatchObject({ code: "tools_owners_only" });
    expect(await enter((await token()).token)).toHaveProperty("session");
    await set({ access: "everyone" });
    expect(await enter(t.token)).toHaveProperty("session");
  });

  it("are logged with both states, and a change to the same is not a change", async () => {
    const before = (await log("tools.settings_changed")).length;
    await set({});
    expect(await log("tools.settings_changed")).toHaveLength(before);
    await set({ readOnly: true });
    expect((await log("tools.settings_changed")).at(-1)!.details).toMatchObject({
      before: { access: "everyone", readOnly: false, publishing: true },
      after: { access: "everyone", readOnly: true, publishing: true },
    });
  });

  it("refuse a value that is not one of them", async () => {
    expect(
      await setToolSettings(fx.db, owner(), { access: "admins", readOnly: false, publishing: false }),
    ).toMatchObject({ ok: false, status: 400 });
  });
});

describe("access tokens", () => {
  it("are shown once: the database and the log hold no token, only its last four characters", async () => {
    const t = await token();
    expect(t.token).toMatch(/^ivz_pat_[A-Za-z0-9_-]{43}$/);
    const [row] = await fx.db.select().from(accessTokens);
    expect(row!.lastFour).toBe(t.token.slice(-4));
    expect(JSON.stringify(row)).not.toContain(t.token.slice(8, 30));
    const entry = (await log("tools.token_created")).at(-1)!;
    expect(entry).toMatchObject({
      targetLabel: "Build script",
      details: { scopes: ["read", "write", "publish"], endsAt: expect.any(String) },
    });
    await enter(t.token);
    expect(JSON.stringify(await fx.db.select().from(activityLog))).not.toContain(t.token.slice(8, 30));
  });

  it("refuse a missing name, no scope, an end date beyond a year and apps the member cannot reach", async () => {
    const actor = { memberId: writerId, email: "w@example.com", name: "W", ip: null, appScope: ["gridora"] };
    const good = { name: "x", scopes: ["read"], days: 30 };
    for (const [change, field] of [
      [{ name: " " }, "name"],
      [{ scopes: ["admin"] }, "scopes"],
      [{ days: 366 }, "days"],
      [{ days: 0 }, "days"],
      [{ apps: ["another-app"] }, "apps"],
      [{ apps: [] }, "apps"],
    ] as const)
      expect(await createAccessToken(fx.deps, actor, { ...good, ...change })).toMatchObject({
        ok: false,
        status: 400,
        field,
      });
  });

  it("say what is wrong with a name: none given, or too long", async () => {
    const actor = { ...owner(), appScope: null };
    const named = (name: string) =>
      createAccessToken(fx.deps, actor, { name, scopes: ["read"], days: 30, apps: null });
    for (const empty of ["", "   "])
      expect(await named(empty)).toMatchObject({ field: "name", message: "Give the token a name." });
    expect(await named("x".repeat(61))).toMatchObject({
      field: "name",
      message: "A token name can have at most 60 characters.",
    });
    expect(await named("x".repeat(60))).toMatchObject({ ok: true });
  });

  it("stop working at their end date and at once when they are revoked", async () => {
    const t = await token();
    const real = fx.clock.now;
    fx.clock.now = new Date(real.getTime() + 30 * DAY);
    expect(await enter(t.token)).toMatchObject({ status: 401, code: "signed_out" });
    fx.clock.now = real;
    expect(await enter(t.token)).toHaveProperty("session");
    expect(await revokeAccessToken(fx.deps, owner(), t.id, { everyone: false })).toEqual({ ok: true });
    expect(await enter(t.token)).toMatchObject({ status: 401 });
    expect(await listAccessTokens(fx.deps, fx.ownerId)).toEqual([]);
  });

  it("can be ended by their member or an Owner, and by nobody else", async () => {
    const t = await token(writerId);
    const admin = { memberId: adminId, email: "admin@example.com", name: "Admin", ip: null };
    expect(await revokeAccessToken(fx.deps, admin, t.id, { everyone: false })).toMatchObject({ status: 404 });
    expect(await revokeAccessToken(fx.deps, admin, "not-an-id", { everyone: true })).toMatchObject({
      status: 404,
    });
    expect(await revokeAccessToken(fx.deps, owner(), t.id, { everyone: true })).toEqual({ ok: true });
    expect((await log("tools.token_revoked")).at(-1)!.details).toEqual({ ofMember: writerId });
  });
});

describe("who a bearer token acts for", () => {
  it("is not decided by a token in the address, a session token or a cookie", async () => {
    const t = await token();
    const { token: session } = await createSession(fx.deps, { memberId: fx.ownerId });
    expect(await enter(null, `/api/v1/posts?access_token=${t.token}`)).toMatchObject({ status: 401 });
    expect(await enter(session)).toMatchObject({ status: 401 });
    expect(await enter(`ivz_pat_${session}`)).toMatchObject({ status: 401 });
    expect(await enter(null, "/api/v1/posts", { cookie: `studio_session=${session}` })).toMatchObject({
      status: 401,
    });
  });

  it("is the member as they are now: a new role and a removal count from the next call", async () => {
    const id = await member("changing@example.com", "editor");
    const t = await token(id);
    expect(mayRun(await caller(t.token), PUBLISH)).toBeNull();
    const [viewer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "viewer"));
    await fx.db.update(members).set({ roleId: viewer!.id }).where(eq(members.id, id));
    expect(mayRun(await caller(t.token), PUBLISH)).toMatchObject({ code: "forbidden" });
    await fx.db.update(members).set({ status: "suspended" }).where(eq(members.id, id));
    expect(await enter(t.token)).toMatchObject({ status: 401 });
    await fx.db.update(members).set({ status: "active" }).where(eq(members.id, id));
    expect(
      (await removeMember(fx.deps, { ...owner(), roleKey: "owner", permissions: [] } as never, id)).ok,
    ).toBe(true);
    await fx.db.update(members).set({ status: "active" }).where(eq(members.id, id));
    // Inviting them again later does not bring the old token back.
    expect(await enter(t.token)).toMatchObject({ status: 401 });
  });

  it("reaches only the apps that the member, the role and the token all allow", async () => {
    await fx.temp
      .sql`insert into apps (slug, name) values ('gridora','Gridora'), ('stackly','Stackly') on conflict do nothing`;
    const id = await member("scoped@example.com", "writer", ["gridora", "stackly"]);
    expect((await caller((await token(id, ["read"], ["gridora"])).token)).session.member.appScope).toEqual([
      "gridora",
    ]);
    expect((await caller((await token(id)).token)).session.member.appScope).toEqual(["gridora", "stackly"]);
  });

  it("never holds setup, roles, people, GitHub or AI keys, whoever made it", async () => {
    const { session } = await caller((await token()).token);
    expect(session.role.permissions).toContain("blog.publish");
    for (const p of ["workspace.setup", "workspace.roles", "workspace.members", "workspace.github", "ai.use"])
      expect(session.role.permissions).not.toContain(p);
  });
});

describe("what a tool may do", () => {
  it("is limited by its scopes, naming the one that is missing", async () => {
    const c = await caller((await token(fx.ownerId, ["read", "write"])).token);
    expect(mayRun(c, READ)).toBeNull();
    expect(mayRun(c, WRITE)).toBeNull();
    expect(mayRun(c, PUBLISH)).toMatchObject({ status: 403, code: "insufficient_scope", scope: "publish" });
    // The services see no publishing either, so a queued post waits for approval.
    for (const p of ["blog.publish", "social.schedule", "social.approve"])
      expect(c.session.role.permissions).not.toContain(p);
  });

  it("reaches docs only with their own scope, which reads alone and writes together with write", async () => {
    const posts = await caller((await token()).token);
    for (const rule of [READ_DOC, WRITE_DOC])
      expect(mayRun(posts, rule)).toMatchObject({ code: "insufficient_scope", scope: "docs" });
    expect(posts.session.role.permissions).not.toContain("marketing.docs");
    // Projects and tasks come with the scopes to read and write, as the content plan does.
    expect(posts.session.role.permissions).toEqual(
      expect.arrayContaining(["marketing.tasks", "marketing.manage"]),
    );
    const reads = await caller((await token(fx.ownerId, ["docs"])).token);
    expect(mayRun(reads, READ_DOC)).toBeNull();
    expect(mayRun(reads, READ)).toMatchObject({ code: "insufficient_scope", scope: "read" });
    expect(mayRun(reads, WRITE_DOC)).toMatchObject({ code: "insufficient_scope", scope: "write" });
    const writes = await caller((await token(fx.ownerId, ["docs", "write"])).token);
    expect(mayRun(writes, WRITE_DOC)).toBeNull();
    // Marked, so that no query for docs gives it a private one.
    expect(writes.session.tool).toBe(true);
  });

  it("is limited by Only reading and Allow publishing, whatever its scopes are, naming the setting", async () => {
    const t = await token();
    await set({ readOnly: true });
    expect(mayRun(await caller(t.token), WRITE)).toMatchObject({
      code: "tools_read_only",
      message: expect.stringContaining('"Only reading"'),
    });
    expect(mayRun(await caller(t.token), READ)).toBeNull();
    await set({ publishing: false });
    const c = await caller(t.token);
    expect(mayRun(c, PUBLISH)).toMatchObject({
      code: "publishing_off",
      message: expect.stringContaining('"Allow publishing"'),
    });
    expect(c.session.role.permissions).not.toContain("social.schedule");
  });

  it("is limited by the member's role, and the refusal is recorded with the operation and the tool", async () => {
    const c = await caller((await token(writerId)).token);
    expect(await admitCall(fx.deps, c, PUBLISH)).toMatchObject({ status: 403, code: "forbidden" });
    expect((await log("access.refused")).at(-1)).toMatchObject({
      memberId: writerId,
      targetLabel: "show_post",
      details: { reason: "forbidden", via: { kind: "mcp", name: "Build script" } },
    });
  });

  it("names the tool on every entry a service writes during the call, and on none after it", async () => {
    await caller((await token()).token);
    await record(fx.db, { action: "post.created" });
    expect((await log("post.created")).at(-1)!.details).toEqual({
      via: { kind: "mcp", name: "Build script" },
    });
  });
});

describe("limits", () => {
  it("allow 120 calls and 30 changes a minute per token, and say how long to wait", async () => {
    const t = await token();
    const c = await caller(t.token);
    for (let i = 0; i < 30; i++) expect(await admitCall(fx.deps, c, WRITE)).toBeNull();
    expect(await admitCall(fx.deps, c, WRITE)).toMatchObject({
      status: 429,
      code: "rate_limited",
      retryAfterSeconds: expect.any(Number),
    });
    expect(await admitCall(fx.deps, c, READ)).toBeNull();
    await fx.db
      .update(rateLimitCounters)
      .set({ hits: 120 })
      .where(eq(rateLimitCounters.bucket, "tool-calls"));
    expect(await enter(t.token)).toMatchObject({ status: 429 });
    // Another token is not affected.
    expect(await enter((await token()).token)).toHaveProperty("session");
  });

  it("hold for a tool that Owners only shuts out, so it cannot fill the activity log", async () => {
    const t = await token(writerId);
    await set({ access: "owners" });
    expect(await enter(t.token)).toMatchObject({ code: "tools_owners_only" });
    await fx.db
      .update(rateLimitCounters)
      .set({ hits: 120 })
      .where(eq(rateLimitCounters.bucket, "tool-calls"));
    const before = (await log("access.refused")).length;
    expect(await enter(t.token)).toMatchObject({ status: 429 });
    expect(await log("access.refused")).toHaveLength(before);
    await set({ access: "everyone" });
  });

  it("count failed tokens per address, and never lock out a token that works", async () => {
    const good = await token();
    for (let i = 0; i < 30; i++) expect(await enter("ivz_pat_wrong-token")).toMatchObject({ status: 401 });
    expect(await enter("ivz_pat_wrong-token")).toMatchObject({ status: 429 });
    expect(await enter(good.token)).toHaveProperty("session");
  });
});

describe("the first use", () => {
  it("is recorded once, and the last use is kept", async () => {
    const t = await token();
    const before = (await log("tools.token_first_used")).length;
    await enter(t.token);
    await enter(t.token);
    expect(await log("tools.token_first_used")).toHaveLength(before + 1);
    expect((await listAccessTokens(fx.deps, fx.ownerId))[0]!.lastUsedAt).toEqual(fx.clock.now);
  });
});

describe("connected apps", () => {
  async function connect(createdAt = fx.clock.now, lastUsedAt: Date | null = null) {
    await fx.db
      .insert(oauthClients)
      .values({
        clientId: "https://tool.example.com/client.json",
        kind: "metadata",
        name: "Claude",
        redirectUris: [],
      })
      .onConflictDoNothing();
    const [grant] = await fx.db
      .insert(oauthGrants)
      .values({
        clientId: "https://tool.example.com/client.json",
        memberId: writerId,
        clientName: "Claude",
        scopes: ["read"],
        createdAt,
        lastUsedAt,
      })
      .returning();
    const access = `ivz_at_${Math.random().toString(36).slice(2).padEnd(20, "x")}`;
    await fx.db.insert(oauthTokens).values({
      tokenHash: hashAppToken(fx.deps.secret, "access", access),
      grantId: grant!.id,
      kind: "access",
      expiresAt: new Date(fx.clock.now.getTime() + 3_600_000),
    });
    return { access, id: grant!.id };
  }

  it("act for their member with their scopes until they are ended", async () => {
    const app = await connect();
    expect((await caller(app.access)).credential).toMatchObject({
      kind: "app",
      name: "Claude",
      scopes: ["read"],
    });
    expect(await listGrants(fx.deps, writerId)).toMatchObject([
      { clientName: "Claude", site: "tool.example.com" },
    ]);
    expect(
      await endGrant(fx.deps, { ...owner(), memberId: adminId }, app.id, { everyone: false }),
    ).toMatchObject({ status: 404 });
    expect(await endGrant(fx.deps, owner(), app.id, { everyone: true })).toEqual({ ok: true });
    expect(await enter(app.access)).toMatchObject({ status: 401 });
    expect(await listGrants(fx.deps, null)).toEqual([]);
  });

  it("end after 30 days without use, and the clean-up removes what is left over", async () => {
    const old = await connect(
      new Date(fx.clock.now.getTime() - 60 * DAY),
      new Date(fx.clock.now.getTime() - 31 * DAY),
    );
    const used = await connect(
      new Date(fx.clock.now.getTime() - 60 * DAY),
      new Date(fx.clock.now.getTime() - 5 * DAY),
    );
    expect(await enter(old.access)).toMatchObject({ status: 401 });
    expect(await enter(used.access)).toHaveProperty("session");
    await fx.db.insert(oauthClients).values({
      clientId: "nobody-allowed-it",
      kind: "registered",
      name: "X",
      redirectUris: [],
      createdAt: new Date(fx.clock.now.getTime() - 2 * DAY),
    });
    expect(await cleanUpTools(fx.db, fx.clock.now)).toMatchObject({ grants: 1, clients: 1 });
    expect((await fx.db.select().from(oauthGrants).where(eq(oauthGrants.id, old.id)))[0]).toMatchObject({
      endedReason: "unused",
    });
  });
});
