import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { listRequests, resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { csrfTokenFor } from "../auth/csrf";
import { createSession, type ResolvedSession } from "../auth/sessions";
import { createSecretBox } from "../crypto/secrets";
import { activityLog, aiKeys, members, rateLimitCounters, roles } from "../db/schema";
import { guardRequest } from "../rbac/guard";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import type { AiProviderId } from "./catalogue";
import {
  aiUse,
  chooseAi,
  connectAi,
  shareAi,
  teamKeys,
  usableKey,
  usableKeys,
  type AiDeps,
} from "./connection";
import { handleConnect, handleShare } from "./http";
import { handleModelChoice, handleModelList } from "./model-http";
import { createAiProviders } from "./providers";
import { handleSuggest } from "./suggest";

/** specs/team-ai-provider: one person connects a provider, and the team writes with it. */
let fx: AuthFixture;
let mock: Awaited<ReturnType<typeof startMockServer>>;
let deps: AiDeps;
const box = createSecretBox({ current: 1, keys: { 1: Buffer.alloc(32, 7) } });

type Who = { id: string; token: string; csrf: string };
let owner: Who;
let admin: Who;
let editor: Who;

async function person(email: string, role: string): Promise<Who> {
  const id = role === "owner" ? fx.ownerId : await fx.addMember(email);
  const [r] = await fx.db.select().from(roles).where(eq(roles.builtInKey, role));
  await fx.db.update(members).set({ roleId: r!.id }).where(eq(members.id, id));
  const { token, session } = await createSession(fx.deps, { memberId: id });
  return { id, token, csrf: csrfTokenFor(session.csrfSecret) };
}
const actor = (who: Who) => ({ memberId: who.id, email: "", name: "", ip: null });
async function connect(who: Who, key: string, shared?: boolean, provider: AiProviderId = "openai") {
  expect(await connectAi(deps, actor(who), provider, key, shared)).toMatchObject({ ok: true });
  await chooseAi(deps, who.id, provider, `model-of-${key.replace("sk-mock-", "")}`);
}

/** What a route does: the guard, then the handler. */
async function call(
  who: Who,
  permission: "ai.use" | "ai.connect",
  handler: (session: ResolvedSession, request: Request) => Promise<Response>,
  body?: unknown,
) {
  const request = new Request(`${fx.deps.appUrl}/api/ai${body ? "" : "?provider=openai"}`, {
    method: body ? "POST" : "GET",
    headers: {
      origin: fx.deps.appUrl,
      cookie: `studio_session=${who.token}`,
      "x-csrf-token": who.csrf,
      "content-type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const guard = await guardRequest(fx.deps, request, permission);
  return guard.ok ? handler(guard.session, request) : guard.response;
}
const suggest = (who: Who, over = {}) =>
  call(who, "ai.use", (s, r) => handleSuggest(deps, s, r), {
    action: "shorten",
    text: "one two three four",
    provider: "openai",
    ...over,
  });
const calls = () => listRequests({ service: "openai" }).filter((r) => r.path === "/v1/responses");
const setRole = (key: string, change: (permissions: string[]) => string[]) =>
  fx.db.transaction(async (tx) => {
    const [r] = await tx.select().from(roles).where(eq(roles.builtInKey, key));
    await tx
      .update(roles)
      .set({ permissions: change(r!.permissions) })
      .where(eq(roles.id, r!.id));
  });

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  fx = await createAuthFixture();
  deps = { db: fx.db, box, providers: createAiProviders(mockAiUrls(mock.url)) };
  owner = await person("", "owner");
  admin = await person("team-admin@example.com", "admin");
  editor = await person("team-editor@example.com", "editor");
});
afterAll(async () => {
  await mock.close();
  await fx.close();
});
beforeEach(async () => {
  resetAll();
  await fx.db.delete(aiKeys);
  await fx.db.delete(rateLimitCounters);
});

describe("writing with the key of the team", () => {
  it("lets an Editor without a key write with the Owner's key and model, and never shows the key", async () => {
    await connect(owner, "sk-mock-owner", true);
    resetAll();
    const res = await suggest(editor);
    expect(res.status).toBe(200);
    const [request] = calls();
    expect(await usableKey(deps, editor.id, "openai")).toMatchObject({
      ok: true,
      key: "sk-mock-owner",
      team: true,
    });
    expect((request!.body as { model: string }).model).toBe("model-of-owner");
    const use = await call(editor, "ai.use", async (session) => Response.json(await aiUse(deps, session)));
    expect(await use.json()).toEqual({
      provider: "openai",
      model: "model-of-owner",
      connected: ["openai"],
      team: true,
      mayConnect: false,
    });
    expect(JSON.stringify([await usableKeys(deps, editor.id), await teamKeys(deps)])).not.toContain(
      "sk-mock",
    );
  });

  it("keeps the model of the team, whatever the request names, and lists no other", async () => {
    await connect(owner, "sk-mock-owner", true);
    resetAll();
    expect((await suggest(editor, { model: "a-dearer-model" })).status).toBe(200);
    expect((calls()[0]!.body as { model: string }).model).toBe("model-of-owner");
    const list = await call(editor, "ai.use", (s, r) => handleModelList(deps, s, r));
    expect(await list.json()).toMatchObject({ models: ["model-of-owner"], typed: false });
    const choice = await call(editor, "ai.use", (s, r) => handleModelChoice(deps, s, r), {
      provider: "openai",
      model: "a-dearer-model",
    });
    expect(choice.status).toBe(409);
    expect((await teamKeys(deps))[0]!.model).toBe("model-of-owner");
  });

  it("does not use a key that is not shared, and says whom to ask", async () => {
    await connect(owner, "sk-mock-owner");
    resetAll();
    const res = await suggest(editor);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "not_connected",
      message: expect.stringContaining("Ask an Owner"),
    });
    expect(calls()).toHaveLength(0);
  });

  it("uses the person's own key when they have one, and only that", async () => {
    await connect(owner, "sk-mock-owner", true);
    await connect(owner, "sk-mock-claude", true, "anthropic");
    await connect(editor, "sk-mock-editor");
    expect(await usableKey(deps, editor.id, "openai")).toMatchObject({ key: "sk-mock-editor", team: false });
    expect(await usableKey(deps, editor.id, "anthropic")).toMatchObject({ ok: false, code: "not_connected" });
    expect(await usableKeys(deps, editor.id)).toMatchObject({ inUse: "openai", team: false });
  });

  it("speaks of the team's key when the provider refuses it", async () => {
    await connect(owner, "sk-mock-owner", true);
    await fx.db.update(aiKeys).set({ credentialEnc: box.encrypt("sk-not-accepted-1234") });
    const { message } = (await (await suggest(editor)).json()) as { message: string };
    expect(message).toContain("key of the team");
    expect(message).not.toContain("your key");
  });

  it("does nothing for a role without AI writing help", async () => {
    await connect(owner, "sk-mock-owner", true);
    resetAll();
    await setRole("editor", (p) => p.filter((x) => x !== "ai.use"));
    try {
      expect((await suggest(editor)).status).toBe(403);
      expect(calls()).toHaveLength(0);
    } finally {
      await setRole("editor", (p) => [...p, "ai.use"]);
    }
  });
});

describe("how long and whose", () => {
  it("ends with its person: suspended, or a role that lost the permission", async () => {
    await connect(admin, "sk-mock-admin", true);
    expect(await usableKeys(deps, editor.id)).toMatchObject({ team: true });
    await fx.db.update(members).set({ status: "suspended" }).where(eq(members.id, admin.id));
    expect(await usableKeys(deps, editor.id)).toMatchObject({ inUse: null, team: false });
    await fx.db.update(members).set({ status: "active" }).where(eq(members.id, admin.id));
    await setRole("admin", (p) => p.filter((x) => x !== "ai.connect"));
    try {
      expect(await usableKey(deps, editor.id, "openai")).toMatchObject({ ok: false, code: "not_connected" });
    } finally {
      await setRole("admin", (p) => [...p, "ai.connect"]);
    }
    expect(await usableKeys(deps, editor.id)).toMatchObject({ inUse: "openai", team: true });
  });

  it("takes an Owner's key before the newer one of an Admin", async () => {
    await connect(owner, "sk-mock-owner", true);
    await connect(admin, "sk-mock-admin", true);
    expect(await usableKey(deps, editor.id, "openai")).toMatchObject({ key: "sk-mock-owner" });
  });
});

describe("who connects and shares", () => {
  it("refuses a key from a role that does not connect providers, and stores nothing", async () => {
    const body = { provider: "openai", key: "sk-mock-editor", shared: true };
    const res = await call(editor, "ai.connect", (s, r) => handleConnect(deps, s, r, null), body);
    expect(res.status).toBe(403);
    expect(await fx.db.select().from(aiKeys)).toHaveLength(0);
  });

  it("shares on connecting only when asked, and a replaced key stays as it was", async () => {
    const send = (over: object) =>
      call(owner, "ai.connect", (s, r) => handleConnect(deps, s, r, null), {
        provider: "openai",
        key: "sk-mock-owner",
        ...over,
      });
    const shared = async () => (await fx.db.select().from(aiKeys))[0]!.shared;
    expect((await send({})).status).toBe(200);
    expect(await shared()).toBe(false);
    await send({ shared: true });
    expect(await shared()).toBe(true);
    await send({ key: "sk-mock-new" });
    expect(await shared()).toBe(true);
  });

  it("shares and takes back with the switch, and Activity says so once each", async () => {
    await connect(owner, "sk-mock-owner");
    const send = (shared: unknown) =>
      call(owner, "ai.connect", (s, r) => handleShare(deps, s, r, null), { provider: "openai", shared });
    expect((await send(true)).status).toBe(200);
    expect(await usableKeys(deps, editor.id)).toMatchObject({ team: true });
    await send(true);
    await send(false);
    expect(await usableKeys(deps, editor.id)).toMatchObject({ inUse: null });
    expect((await send("yes")).status).toBe(422);
    const log = await fx.db.select().from(activityLog).orderBy(desc(activityLog.id)).limit(3);
    expect(log.map((e) => e.action)).toEqual(["ai.unshared", "ai.shared", "ai.connected"]);
    expect(await shareAi(deps, actor(admin), "openai", true)).toBe(false);
  });
});
