import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { aiConnections, aiKeys, activityLog, members } from "../db/schema";
import { createSecretBox } from "../crypto/secrets";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { AI_PROVIDER_IDS, AI_PROVIDERS } from "./catalogue";
import {
  connectAi,
  connectionStates,
  disconnectAi,
  ownKeys,
  ownMasks,
  readKey,
  chooseAi,
  type AiDeps,
} from "./connection";
import { createAiProviders } from "./providers";

let fx: AuthFixture;
let mock: Awaited<ReturnType<typeof startMockServer>>;
let deps: AiDeps;
let writerId: string;
const box = createSecretBox({ current: 1, keys: { 1: Buffer.alloc(32, 9) } });
const actor = (memberId: string, email: string) => ({ memberId, email, name: "", ip: null });

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  fx = await createAuthFixture();
  writerId = await fx.addMember("writer@example.com");
  deps = { db: fx.db, box, providers: createAiProviders(mockAiUrls(mock.url)) };
});
afterAll(async () => {
  await mock.close();
  await fx.close();
});
beforeEach(async () => {
  resetAll();
  await fx.db.delete(aiKeys);
  await fx.db.delete(aiConnections);
});

describe("per-person AI connection", () => {
  it("checks the key, stores it sealed, and says connected", async () => {
    const result = await connectAi(
      deps,
      actor(writerId, "writer@example.com"),
      "openai",
      "  sk-mock-writer-key  ",
    );
    expect(result.ok).toBe(true);
    const [row] = await fx.db.select().from(aiKeys);
    expect(row!.memberId).toBe(writerId);
    expect(row!.credentialEnc).not.toContain("sk-mock-writer-key");
    expect(box.decrypt(row!.credentialEnc)).toBe("sk-mock-writer-key");
    expect(await ownKeys(deps, writerId)).toMatchObject({
      inUse: "openai",
      connected: [{ provider: "openai" }],
    });
  });

  it("stores nothing when the provider rejects the key", async () => {
    const result = await connectAi(
      deps,
      actor(writerId, "writer@example.com"),
      "openai",
      "sk-not-accepted-1234",
    );
    expect(result).toMatchObject({ ok: false, code: "invalid_key", status: 422 });
    expect(JSON.stringify(result)).not.toContain("sk-not-accepted-1234");
    expect(await fx.db.select().from(aiKeys)).toHaveLength(0);
  });

  it("stores nothing for a malformed key or an unreachable provider", async () => {
    expect(await connectAi(deps, actor(writerId, "w@example.com"), "openai", "two words")).toMatchObject({
      ok: false,
      code: "key_malformed",
    });
    expect(await connectAi(deps, actor(writerId, "w@example.com"), "openai", 42)).toMatchObject({
      ok: false,
    });
    const down = { ...deps, providers: createAiProviders(mockAiUrls("http://127.0.0.1:1")) };
    expect(await connectAi(down, actor(writerId, "w@example.com"), "openai", "sk-mock-x")).toMatchObject({
      ok: false,
      code: "unreachable",
      status: 502,
    });
    expect(await fx.db.select().from(aiKeys)).toHaveLength(0);
  });

  it("replaces the key on a second connect and keeps one row", async () => {
    await connectAi(deps, actor(writerId, "w@example.com"), "openai", "sk-mock-first");
    await connectAi(deps, actor(writerId, "w@example.com"), "openai", "sk-mock-second");
    const rows = await fx.db.select().from(aiKeys);
    expect(rows).toHaveLength(1);
    expect(box.decrypt(rows[0]!.credentialEnc)).toBe("sk-mock-second");
  });

  it("lets an Owner see only connected or not, and gives them no way to read or use the key", async () => {
    await connectAi(deps, actor(writerId, "w@example.com"), "openai", "sk-mock-writer-key");
    const states = await connectionStates(fx.db, [fx.ownerId, writerId]);
    expect(states.get(writerId)).toBe(true);
    expect(states.get(fx.ownerId)).toBe(false);
    // The Owner's own id finds no key, and the Owner's connection is separate from the writer's.
    expect(await readKey(deps, fx.ownerId, "openai")).toEqual({ ok: false, code: "not_connected" });
    expect(await ownKeys(deps, fx.ownerId)).toEqual({ inUse: null, connected: [] });
    const [shown] = (await ownKeys(deps, writerId)).connected;
    expect(Object.keys(shown!).sort()).toEqual(["checkedAt", "model", "provider", "shared"]);
  });

  it("reads the key back only for its own member, and reports an unreadable one", async () => {
    await connectAi(deps, actor(writerId, "w@example.com"), "openai", "sk-mock-writer-key");
    expect(await readKey(deps, writerId, "openai")).toEqual({ ok: true, key: "sk-mock-writer-key" });
    await fx.db
      .update(aiKeys)
      .set({ credentialEnc: "v1:AAAAAAAAAAAAAAAA::AAAA" })
      .where(eq(aiKeys.memberId, writerId));
    expect(await readKey(deps, writerId, "openai")).toEqual({ ok: false, code: "unreadable" });
  });

  it("shows the person their own key masked, with no more than its last four characters", async () => {
    await connectAi(deps, actor(writerId, "w@example.com"), "openai", "sk-mock-writer-key-with-7f3a");
    await connectAi(deps, actor(writerId, "w@example.com"), "deepseek", "sk-mock-short");
    expect(await ownMasks(deps, writerId)).toEqual({ openai: "••••••••••••7f3a", deepseek: "••••••••••••" });
    expect(await ownMasks(deps, fx.ownerId)).toEqual({});
    await fx.db
      .update(aiKeys)
      .set({ credentialEnc: "v1:AAAAAAAAAAAAAAAA::AAAA" })
      .where(eq(aiKeys.provider, "openai"));
    expect(await ownMasks(deps, writerId)).toEqual({ openai: null, deepseek: "••••••••••••" });
  });

  it("removes the key, and does nothing the second time", async () => {
    await connectAi(deps, actor(writerId, "w@example.com"), "openai", "sk-mock-writer-key");
    expect(await disconnectAi(deps, actor(writerId, "w@example.com"), "openai")).toBe(true);
    expect(await fx.db.select().from(aiKeys)).toHaveLength(0);
    expect(await disconnectAi(deps, actor(writerId, "w@example.com"), "openai")).toBe(false);
  });

  it("logs connect and disconnect without the key", async () => {
    await connectAi(deps, actor(writerId, "w@example.com"), "openai", "sk-mock-writer-key");
    await disconnectAi(deps, actor(writerId, "w@example.com"), "openai");
    const rows = await fx.db.select().from(activityLog);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["ai.connected", "ai.disconnected"]));
    expect(JSON.stringify(rows)).not.toContain("sk-mock-writer-key");
  });

  it("removes the key when the member is removed", async () => {
    const id = await fx.addMember("gone@example.com");
    await connectAi(deps, actor(id, "gone@example.com"), "openai", "sk-mock-gone");
    await fx.db.delete(members).where(eq(members.id, id));
    expect(await fx.db.select().from(aiKeys)).toHaveLength(0);
  });
});

describe("more than one provider", () => {
  const me = () => actor(writerId, "w@example.com");

  it.each(AI_PROVIDER_IDS)("checks, seals and removes a key for %s", async (provider) => {
    expect(await connectAi(deps, me(), provider, "wrong-key-1234")).toMatchObject({
      ok: false,
      code: "invalid_key",
      message: expect.stringContaining(AI_PROVIDERS[provider].name),
    });
    expect(await fx.db.select().from(aiKeys)).toHaveLength(0);
    expect((await connectAi(deps, me(), provider, "sk-mock-mine")).ok).toBe(true);
    const [row] = await fx.db.select().from(aiKeys);
    expect(row!.provider).toBe(provider);
    expect(row!.credentialEnc).not.toContain("sk-mock-mine");
    expect(await readKey(deps, writerId, provider)).toEqual({ ok: true, key: "sk-mock-mine" });
    expect(await disconnectAi(deps, me(), provider)).toBe(true);
    expect(await readKey(deps, writerId, provider)).toEqual({ ok: false, code: "not_connected" });
  });

  it("refuses a provider the Studio does not know", async () => {
    for (const bad of ["constructor", "", 7, null])
      expect(await connectAi(deps, me(), bad, "sk-mock-mine")).toMatchObject({
        ok: false,
        code: "provider_unknown",
      });
    expect(await fx.db.select().from(aiKeys)).toHaveLength(0);
  });

  it("uses the provider connected or chosen last, and falls back when that one is removed", async () => {
    await connectAi(deps, me(), "openai", "sk-mock-a");
    await connectAi(deps, me(), "anthropic", "sk-mock-b");
    expect((await ownKeys(deps, writerId)).inUse).toBe("anthropic");
    expect(await chooseAi(deps, writerId, "openai")).toBe(true);
    expect(await ownKeys(deps, writerId)).toMatchObject({
      inUse: "openai",
      connected: [{ provider: "openai" }, { provider: "anthropic" }],
    });
    expect(await chooseAi(deps, writerId, "glm")).toBe(false);
    expect(await chooseAi(deps, fx.ownerId, "openai")).toBe(false);
    await disconnectAi(deps, me(), "openai");
    expect((await ownKeys(deps, writerId)).inUse).toBe("anthropic");
    expect(await readKey(deps, writerId, "openai")).toEqual({ ok: false, code: "not_connected" });
  });

  it("keeps one provider's key when another's is refused", async () => {
    await connectAi(deps, me(), "openai", "sk-mock-a");
    await connectAi(deps, me(), "deepseek", "wrong-key-1234");
    expect(await ownKeys(deps, writerId)).toMatchObject({
      inUse: "openai",
      connected: [{ provider: "openai" }],
    });
  });

  it("leaves no copy of a replaced or removed OpenAI key in the table of the version before", async () => {
    const old = { memberId: writerId, credentialEnc: box.encrypt("sk-mock-old"), checkedAt: new Date() };
    await fx.db.insert(aiConnections).values(old);
    await connectAi(deps, me(), "anthropic", "sk-mock-b");
    expect(await fx.db.select().from(aiConnections)).toHaveLength(1);
    await connectAi(deps, me(), "openai", "sk-mock-new");
    expect(await fx.db.select().from(aiConnections)).toHaveLength(0);
    await fx.db.insert(aiConnections).values(old);
    await disconnectAi(deps, me(), "openai");
    expect(await fx.db.select().from(aiConnections)).toHaveLength(0);
  });

  it("does not look at a stored provider this version does not know", async () => {
    const row = { memberId: writerId, credentialEnc: box.encrypt("sk-mock-x"), checkedAt: new Date() };
    await fx.db.insert(aiKeys).values({ ...row, provider: "later-provider" });
    expect(await ownKeys(deps, writerId)).toEqual({ inUse: null, connected: [] });
  });

  it("names the provider in the activity log, never the key", async () => {
    await connectAi(deps, me(), "glm", "sk-mock-glm-key");
    const rows = await fx.db.select().from(activityLog).orderBy(desc(activityLog.id)).limit(1);
    const [row] = rows;
    expect(row).toMatchObject({ action: "ai.connected", details: { provider: "GLM (Z.ai)" } });
    expect(JSON.stringify(row)).not.toContain("sk-mock-glm-key");
  });
});
