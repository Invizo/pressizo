import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { csrfTokenFor } from "../auth/csrf";
import { createSession } from "../auth/sessions";
import { activityLog, aiKeys, members, rateLimitCounters, roles } from "../db/schema";
import { createSecretBox } from "../crypto/secrets";
import { guardRequest } from "../rbac/guard";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { listRequests, resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { AI_PROVIDER_IDS, AI_PROVIDERS, type AiProviderId } from "./catalogue";
import { connectAi, ownKeys, type AiDeps } from "./connection";
import { handleModelChoice, handleModelList } from "./model-http";
import { createAiProviders } from "./providers";
import { handleSuggest } from "./suggest";
import { initLogger } from "../logging/logger";

let fx: AuthFixture;
let mock: Awaited<ReturnType<typeof startMockServer>>;
let deps: AiDeps;
const box = createSecretBox({ current: 1, keys: { 1: Buffer.alloc(32, 5) } });
type Who = { id: string; token: string; csrf: string };
let writer: Who;
let owner: Who;

async function person(email: string, role: string, appScope: string[] | null = null): Promise<Who> {
  const id = email === "owner@example.com" ? fx.ownerId : await fx.addMember(email);
  if (role !== "owner") {
    const [r] = await fx.db.select().from(roles).where(eq(roles.builtInKey, role));
    await fx.db.update(members).set({ roleId: r!.id, appScope }).where(eq(members.id, id));
  }
  const { token, session } = await createSession(fx.deps, { memberId: id });
  return { id, token, csrf: csrfTokenFor(session.csrfSecret) };
}

/** What the route does: the guard, then the handler. */
async function suggest(who: Who, body: unknown, env?: string, now?: Date) {
  const request = new Request(`${fx.deps.appUrl}/api/ai/suggest`, {
    method: "POST",
    headers: {
      origin: fx.deps.appUrl,
      cookie: `studio_session=${who.token}`,
      "x-csrf-token": who.csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const g = await guardRequest(fx.deps, request, "ai.use");
  if (!g.ok) return g.response;
  return handleSuggest({ ...deps, envModel: env }, g.session, request, now);
}
const providerCalls = () => listRequests({ service: "openai" }).filter((r) => r.path === "/v1/responses");
/** The model a person chose for a provider they have connected. */
const useModel = (who: Who, model: string, provider: AiProviderId = "openai") =>
  fx.db
    .update(aiKeys)
    .set({ model })
    .where(and(eq(aiKeys.memberId, who.id), eq(aiKeys.provider, provider)));

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  fx = await createAuthFixture();
  deps = { db: fx.db, box, providers: createAiProviders(mockAiUrls(mock.url)) };
  writer = await person("writer@example.com", "writer", ["gridora"]);
  owner = await person("owner@example.com", "owner");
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

/** Connects a key and, unless told otherwise, chooses a model for it. */
async function connect(
  who: Who,
  key: string,
  provider: AiProviderId = "openai",
  model: string | null = "mock-model",
) {
  await connectAi(deps, { memberId: who.id, email: "x@example.com", name: "", ip: null }, provider, key);
  if (model) await useModel(who, model, provider);
}

describe("POST /api/ai/suggest", () => {
  it("makes one provider call for a Send, with the fixed instruction and the text, and returns the suggestion", async () => {
    await connect(writer, "sk-mock-writer");
    resetAll();
    const res = await suggest(writer, { action: "rewrite", text: "Hello there", instruction: "Warmer" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ suggestion: "Suggestion: Hello there", model: "mock-model" });
    const calls = providerCalls();
    expect(calls).toHaveLength(1);
    const body = calls[0]!.body as { instructions: string; input: string; model: string };
    expect(body.model).toBe("mock-model");
    expect(body.input).toBe("Hello there");
    expect(body.instructions).toContain("Rewrite the text you are given");
    expect(body.instructions).toContain("The person's instruction: Warmer");
  });

  it("uses the writer's own key, not another person's", async () => {
    await connect(owner, "sk-mock-owner");
    // The writer has no key of their own: the Owner's does not stand in.
    resetAll();
    const res = await suggest(writer, { action: "shorten", text: "one two three four" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("not_connected");
    expect(providerCalls()).toHaveLength(0);
  });

  it("is 403 after the role loses the permission, with no provider call", async () => {
    await connect(writer, "sk-mock-writer");
    resetAll();
    const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
    const before = role!.permissions;
    await fx.db
      .update(roles)
      .set({ permissions: before.filter((p: string) => p !== "ai.use") })
      .where(eq(roles.id, role!.id));
    try {
      const res = await suggest(writer, { action: "rewrite", text: "Hello" });
      expect(res.status).toBe(403);
      expect(providerCalls()).toHaveLength(0);
    } finally {
      await fx.db.update(roles).set({ permissions: before }).where(eq(roles.id, role!.id));
    }
  });

  it("is 401 signed out and 404 for an app outside the member's scope", async () => {
    await connect(writer, "sk-mock-writer");
    resetAll();
    expect((await suggest({ ...writer, token: "nope" }, { action: "rewrite", text: "x" })).status).toBe(401);
    expect((await suggest(writer, { action: "rewrite", text: "x", app: "fraudguard" })).status).toBe(404);
    expect((await suggest(writer, { action: "rewrite", text: "x", app: "gridora" })).status).toBe(200);
    expect(providerCalls()).toHaveLength(1);
  });

  it("explains a missing model and sends nothing", async () => {
    await connect(writer, "sk-mock-writer", "openai", null);
    resetAll();
    const res = await suggest(writer, { action: "rewrite", text: "x" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("no_model");
    expect(providerCalls()).toHaveLength(0);
  });

  it("uses the model the page named, also when another one was chosen since", async () => {
    await connect(writer, "sk-mock-writer");
    const res = await suggest(writer, { action: "rewrite", text: "x", model: "mock-model-large" });
    expect(((await res.json()) as { model: string }).model).toBe("mock-model-large");
    expect((await suggest(writer, { action: "rewrite", text: "x", model: "has space" })).status).toBe(422);
  });

  it("environment model wins over the person's choice", async () => {
    await connect(writer, "sk-mock-writer");
    const res = await suggest(writer, { action: "rewrite", text: "x" }, "mock-model-large");
    expect(((await res.json()) as { model: string }).model).toBe("mock-model-large");
  });

  it("validates the body before anything is sent", async () => {
    await connect(writer, "sk-mock-writer");
    resetAll();
    for (const body of [
      {},
      { action: "translate", text: "x" },
      { action: "rewrite" },
      { action: "draft" },
      { action: "rewrite", text: "x".repeat(20_001) },
      { action: "shorten", text: "x", maxChars: 0 },
    ]) {
      expect((await suggest(writer, body)).status).toBe(422);
    }
    expect(providerCalls()).toHaveLength(0);
  });

  it("writes for a network with a very long limit, such as Facebook", async () => {
    await connect(writer, "sk-mock-writer");
    const res = await suggest(writer, { action: "social_post", text: "Hello", maxChars: 63_206 });
    expect(res.status).toBe(200);
  });

  it.each([
    ["the text", { action: "rewrite", text: "x".repeat(20_001) }, "The text is too long"],
    [
      "the message",
      { action: "rewrite", text: "x", instruction: "x".repeat(1_001) },
      "Your message is too long",
    ],
    [
      "the skill",
      { action: "social_post", text: "x", skill: "x".repeat(8_001) },
      "The writing skill is too long",
    ],
    ["the model", { action: "rewrite", text: "x", model: "has space" }, "model"],
    ["anything else", { action: "translate", text: "x" }, "Reload the page"],
  ])("says that %s is the reason when it is", async (_what, body, reason) => {
    const res = await suggest(writer, body);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { message: string }).message).toContain(reason);
  });

  it("drafts from an instruction alone", async () => {
    await connect(writer, "sk-mock-writer");
    const res = await suggest(writer, { action: "draft", instruction: "Announce the new editor" });
    expect(res.status).toBe(200);
    const body = providerCalls().at(-1)!.body as { input: string; instructions: string };
    expect(body.input).toContain("no existing text");
    expect(body.instructions).toContain("Announce the new editor");
  });

  it("limits requests per member", async () => {
    await connect(writer, "sk-mock-writer");
    // One moment for all of them: the limit counts by the minute, and a new one that starts in between sets it back.
    const now = new Date();
    let last = 200;
    for (let i = 0; i < 25 && last === 200; i++)
      last = (await suggest(writer, { action: "rewrite", text: "x" }, undefined, now)).status;
    expect(last).toBe(429);
  });

  it("turns provider failures into plain answers that keep the key out", async () => {
    await connect(writer, "sk-mock-ratelimit");
    const limited = await suggest(writer, { action: "rewrite", text: "x" });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("20");
    await connect(writer, "sk-mock-writer", "openai", "missing-model");
    const missing = await suggest(writer, { action: "rewrite", text: "x" });
    expect(missing.status).toBe(409);
    expect(await missing.text()).not.toContain("sk-mock");
  });

  it("logs no text and no key", async () => {
    await connect(writer, "sk-mock-writer-secret");
    const lines: string[] = [];
    initLogger({
      service: "web",
      level: "info",
      destination: { write: (line: string) => void lines.push(line) },
    });
    try {
      await suggest(writer, { action: "rewrite", text: "A very private sentence about Q3 plans" });
    } finally {
      initLogger({ service: "web" });
    }
    expect(lines.some((l) => l.includes("ai.suggest"))).toBe(true);
    const all = lines.join("\n");
    expect(all).not.toContain("private sentence");
    expect(all).not.toContain("sk-mock-writer-secret");
  });
});

describe("a suggestion from the provider the person chose", () => {
  const MODELS: Record<AiProviderId, string> = {
    anthropic: "claude-mock",
    openai: "mock-model",
    deepseek: "deepseek-mock-flash",
    glm: "glm-5.4",
    commandcode: "gpt-mock",
    openrouter: "~openai/gpt-mock-latest",
  };

  it.each(AI_PROVIDER_IDS)("drafts, rewrites and shortens with %s", async (provider) => {
    await connect(writer, "sk-mock-writer", provider, MODELS[provider]);
    for (const body of [
      { action: "draft", instruction: "Announce the new editor" },
      { action: "rewrite", text: "Hello there" },
      { action: "shorten", text: "one two three four" },
    ]) {
      const res = await suggest(writer, { ...body, provider });
      expect(res.status, body.action).toBe(200);
      const answer = (await res.json()) as { suggestion: string; model: string };
      expect(answer.model).toBe(MODELS[provider]);
      expect(answer.suggestion).not.toBe("");
    }
  });

  it("goes only to the provider the page named, never to another one the person has a key for", async () => {
    await connect(writer, "sk-mock-writer", "openai");
    resetAll();
    const res = await suggest(writer, { action: "rewrite", text: "Hello", provider: "deepseek" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "not_connected",
      message: expect.stringContaining("DeepSeek"),
    });
    expect(listRequests({})).toHaveLength(0);
  });

  it("explains that this provider has no model yet, and refuses one it does not know", async () => {
    await connect(writer, "sk-mock-writer", "glm", null);
    const none = await suggest(writer, { action: "rewrite", text: "Hello", provider: "glm" });
    expect(await none.json()).toMatchObject({
      error: "no_model",
      message: expect.stringContaining("GLM (Z.ai)"),
    });
    const odd = await suggest(writer, { action: "rewrite", text: "Hello", provider: "constructor" });
    expect(odd.status).toBe(422);
  });

  it("AI_MODEL is OpenAI's model only", async () => {
    await connect(writer, "sk-mock-writer", "anthropic", MODELS.anthropic);
    const res = await suggest(writer, { action: "rewrite", text: "x", provider: "anthropic" }, "mock-model");
    expect(((await res.json()) as { model: string }).model).toBe("claude-mock");
  });

  it.each([
    ["sk-mock-nocredit", 409, "no_credit"],
    ["sk-mock-noaccess", 409, "not_allowed"],
    ["sk-mock-ratelimit", 429, "rate_limited"],
  ])("explains the key %s", async (key, status, error) => {
    await connect(writer, key, "anthropic", MODELS.anthropic);
    const res = await suggest(writer, { action: "rewrite", text: "x", provider: "anthropic" });
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({
      error,
      message: expect.stringContaining(AI_PROVIDERS.anthropic.name),
    });
  });
});

describe("a chat", () => {
  const lines = async (res: Response) =>
    (await res.text())
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);

  it("sends the answer in pieces, and says when it is whole", async () => {
    await connect(writer, "sk-mock-writer");
    const res = await suggest(writer, { action: "rewrite", text: "Hello there", stream: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, no-transform");
    expect(await lines(res)).toEqual([
      { text: "Suggestion:" },
      { text: " Hello" },
      { text: " there" },
      { done: true },
    ]);
  });

  it("sends the earlier answers with a follow-up", async () => {
    await connect(writer, "sk-mock-writer");
    resetAll();
    const turns = [{ answer: "Hi there", ask: "Friendlier" }];
    const res = await suggest(writer, { action: "rewrite", text: "Hello there", turns, stream: true });
    expect((await lines(res)).map((l) => l.text ?? "").join("")).toBe("Suggestion: Friendlier");
    expect((providerCalls()[0]!.body as { input: unknown }).input).toEqual([
      { role: "user", content: "Hello there" },
      { role: "assistant", content: "Hi there" },
      { role: "user", content: "Friendlier" },
    ]);
  });

  it("puts a failure into the stream in plain words, also after the first piece", async () => {
    await connect(writer, "sk-mock-breaks");
    const broken = await lines(
      await suggest(writer, { action: "rewrite", text: "Hello there", stream: true }),
    );
    expect(broken).toEqual([
      { text: "Suggestion:" },
      { error: "unreachable", message: expect.stringContaining("ChatGPT (OpenAI)") },
    ]);
    await connect(writer, "sk-mock-ratelimit");
    expect(await lines(await suggest(writer, { action: "rewrite", text: "x", stream: true }))).toEqual([
      { error: "rate_limited", message: expect.not.stringContaining("sk-mock") },
    ]);
  });

  it("refuses before anything is sent when there is no key or the chat is too long", async () => {
    expect((await suggest(writer, { action: "rewrite", text: "x", stream: true })).status).toBe(409);
    await connect(writer, "sk-mock-writer");
    resetAll();
    const turn = (answer: string, ask = "Shorter") => ({ answer, ask });
    for (const turns of [
      [turn("")],
      [turn("Hi", " ")],
      [turn("Hi", "x".repeat(1_001))],
      Array.from({ length: 21 }, () => turn("Hi")),
      Array.from({ length: 4 }, () => turn("x".repeat(16_000))),
    ])
      expect((await suggest(writer, { action: "rewrite", text: "x", turns, stream: true })).status).toBe(422);
    expect(providerCalls()).toHaveLength(0);
  });

  it("logs what happened to a stream, without its text", async () => {
    await connect(writer, "sk-mock-slow");
    const out: string[] = [];
    initLogger({
      service: "web",
      level: "info",
      destination: { write: (line: string) => void out.push(line) },
    });
    try {
      const res = await suggest(writer, { action: "rewrite", text: "A very private sentence", stream: true });
      // The person presses Stop after the first word.
      const reader = res.body!.getReader();
      await reader.read();
      await reader.cancel();
      await expect.poll(() => out.join("\n")).toContain("ai suggestion stopped");
    } finally {
      initLogger({ service: "web" });
    }
    expect(out.join("\n")).not.toContain("private sentence");
  });
});

describe("the model a person chooses", () => {
  const call = async (who: Who, init: { provider?: string; body?: unknown }, env?: string) => {
    const query = init.provider === undefined ? "" : `?provider=${init.provider}`;
    const request = new Request(`${fx.deps.appUrl}/api/ai/model${query}`, {
      method: init.body === undefined ? "GET" : "POST",
      headers: {
        origin: fx.deps.appUrl,
        cookie: `studio_session=${who.token}`,
        "x-csrf-token": who.csrf,
        "content-type": "application/json",
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    const g = await guardRequest(fx.deps, request, "ai.use");
    if (!g.ok) return g.response;
    const handle = init.body === undefined ? handleModelList : handleModelChoice;
    return handle({ ...deps, envModel: env }, g.session, request);
  };
  const choose = (who: Who, body: unknown, env?: string) => call(who, { body }, env);
  const list = async (who: Who, provider?: string, env?: string) =>
    (await call(who, provider === undefined ? {} : { provider }, env)).json();

  it("is kept for that person alone, and uses the provider from then on", async () => {
    await connect(writer, "sk-mock-writer", "openai");
    await connect(writer, "sk-mock-writer", "deepseek", null);
    await connect(owner, "sk-mock-owner", "openai");
    const res = await choose(writer, { provider: "openai", model: "mock-model-large" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      inUse: "openai",
      connected: [
        { provider: "openai", model: "mock-model-large" },
        { provider: "deepseek", model: null },
      ],
    });
    expect((await ownKeys(deps, owner.id)).connected).toMatchObject([{ model: "mock-model" }]);
    const sent = await suggest(writer, { action: "rewrite", text: "x" });
    expect(((await sent.json()) as { model: string }).model).toBe("mock-model-large");
  });

  it("stays when the key is replaced, and is not a change of the workspace", async () => {
    await connect(writer, "sk-mock-writer", "openai", null);
    await choose(writer, { provider: "openai", model: "mock-model-large" });
    await connect(writer, "sk-mock-another", "openai", null);
    expect((await ownKeys(deps, writer.id)).connected).toMatchObject([{ model: "mock-model-large" }]);
    const rows = await fx.db.select().from(activityLog).where(eq(activityLog.action, "ai.model_changed"));
    expect(rows).toHaveLength(0);
  });

  it("refuses odd ids, a provider it does not know, and one without the person's own key", async () => {
    await connect(owner, "sk-mock-owner", "deepseek");
    await connect(writer, "sk-mock-writer");
    for (const model of ["has space", "", null, 7])
      expect((await choose(writer, { provider: "openai", model })).status).toBe(422);
    expect((await choose(writer, { provider: "nobody", model: "x" })).status).toBe(422);
    expect((await choose(writer, { provider: "deepseek", model: "x" })).status).toBe(409);
    expect((await ownKeys(deps, writer.id)).connected).toMatchObject([{ model: "mock-model" }]);
  });

  it("cannot be anything but AI_MODEL for OpenAI while the server sets it", async () => {
    await connect(writer, "sk-mock-writer", "openai");
    await connect(writer, "sk-mock-writer", "openrouter", null);
    expect((await choose(writer, { provider: "openai", model: "x" }, "fixed")).status).toBe(409);
    // Picking the fixed one only switches the provider. The person's own choice is still there without AI_MODEL.
    expect((await choose(writer, { provider: "openai", model: "fixed" }, "fixed")).status).toBe(200);
    expect(await ownKeys({ ...deps, envModel: "fixed" }, writer.id)).toMatchObject({
      inUse: "openai",
      connected: [{ provider: "openai", model: "fixed" }, { provider: "openrouter" }],
    });
    expect((await ownKeys(deps, writer.id)).connected[0]).toMatchObject({ model: "mock-model" });
    expect(
      (await choose(writer, { provider: "openrouter", model: "~openai/gpt-mock-latest" }, "fixed")).status,
    ).toBe(200);
    expect(await list(writer, "openai", "fixed")).toMatchObject({
      models: ["fixed"],
      typed: false,
      note: expect.stringContaining("fixed"),
    });
  });

  it("is picked from the models the person's own key can use", async () => {
    await connect(writer, "sk-mock-writer");
    await connect(writer, "sk-mock-writer", "openrouter");
    expect(await list(writer)).toEqual({
      models: ["mock-image-model", "mock-model", "mock-model-large"],
      typed: true,
      note: null,
    });
    expect(await list(writer, "openrouter")).toMatchObject({
      models: ["anthropic/claude-mock", "~openai/gpt-mock-latest"],
    });
    expect((await call(writer, { provider: "nobody" })).status).toBe(422);
  });

  it("says why there is no list: no key yet, a provider that has none, or a key that stopped working", async () => {
    // The Owner's key does not list models for the Writer.
    await connect(owner, "sk-mock-owner", "deepseek");
    expect(await list(writer, "deepseek")).toMatchObject({
      models: null,
      typed: false,
      note: expect.stringContaining("DeepSeek"),
    });
    await connect(writer, "sk-mock-writer", "glm");
    expect(await list(writer, "glm")).toMatchObject({
      models: null,
      typed: true,
      note: expect.stringContaining("does not offer a list"),
    });
    await connect(writer, "sk-mock-writer", "deepseek");
    await fx.db
      .update(aiKeys)
      .set({ credentialEnc: box.encrypt("revoked-key-1234") })
      .where(and(eq(aiKeys.memberId, writer.id), eq(aiKeys.provider, "deepseek")));
    expect(await list(writer, "deepseek")).toMatchObject({
      models: null,
      typed: true,
      note: expect.stringContaining("could not be loaded"),
    });
  });
});
