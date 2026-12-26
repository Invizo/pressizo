import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listRequests, resetAll } from "../state";
import { startMockServer } from "../testing";

let mock: Awaited<ReturnType<typeof startMockServer>>;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
});
afterAll(() => mock.close());

const SESSION = { "commandcode-session-id": "00000000-0000-4000-8000-000000000000" };
const CHAT = [
  { service: "deepseek", path: "/deepseek/chat/completions", model: "deepseek-mock-flash", headers: {} },
  { service: "zai", path: "/zai/api/paas/v4/chat/completions", model: "glm-5.4", headers: {} },
  {
    service: "commandcode",
    path: "/commandcode/provider/v1/chat/completions",
    model: "gpt-mock",
    headers: SESSION,
  },
  {
    service: "openrouter",
    path: "/openrouter/api/v1/chat/completions",
    model: "anthropic/claude-mock",
    headers: {},
  },
] as const;

const post = (path: string, key: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${mock.url}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const get = (path: string, key?: string, headers: Record<string, string> = {}) =>
  fetch(`${mock.url}${path}`, {
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
  });
const chatBody = (model: string) => ({
  model,
  messages: [
    { role: "system", content: "Rewrite" },
    { role: "user", content: "Hello" },
  ],
});

describe.each(CHAT)("the $service mock", ({ service, path, model, headers }) => {
  it("answers a chat request, and each failure key with an error status", async () => {
    const ok = await post(path, "sk-mock-ok", chatBody(model), headers);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as any).choices[0].message.content).toBe("Suggestion: Hello");
    expect((await post(path, "wrong", chatBody(model), headers)).status).toBe(401);
    expect((await post(path, "sk-mock-ratelimit", chatBody(model), headers)).status).toBe(429);
    expect((await post(path, "sk-mock-nocredit", chatBody(model), headers)).ok).toBe(false);
    expect((await post(path, "sk-mock-noaccess", chatBody(model), headers)).status).toBe(403);
    expect((await post(path, "sk-mock-ok", chatBody("missing-model"), headers)).ok).toBe(false);
  });

  it("logs the call under its own name with the key left out", async () => {
    resetAll();
    await post(path, "sk-mock-ok", chatBody(model), headers);
    const logged = listRequests({ service });
    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged)).not.toContain("sk-mock-ok");
  });
});

describe("the Claude mock", () => {
  const version = { "anthropic-version": "2026-10-21" };
  const message = {
    model: "claude-mock",
    max_tokens: 100,
    system: "Rewrite",
    messages: [{ role: "user", content: "Hi" }],
  };

  it("wants the version header and max_tokens, and answers with a text block", async () => {
    expect((await post("/anthropic/v1/messages", "sk-mock-ok", message)).status).toBe(400);
    const { max_tokens: _, ...short } = message;
    expect((await post("/anthropic/v1/messages", "sk-mock-ok", short, version)).status).toBe(400);
    const ok = await post("/anthropic/v1/messages", "sk-mock-ok", message, version);
    expect(((await ok.json()) as any).content.at(-1)).toEqual({ type: "text", text: "Suggestion: Hi" });
  });

  it("lists models only for a key", async () => {
    expect((await get("/anthropic/v1/models", undefined, version)).status).toBe(401);
    expect((await get("/anthropic/v1/models", "sk-mock-ok", version)).status).toBe(200);
  });
});

describe("model lists", () => {
  it("are public at Command Code and need a key at DeepSeek and OpenRouter; Z.ai has none", async () => {
    expect((await get("/commandcode/provider/v1/models")).status).toBe(200);
    expect((await get("/deepseek/models")).status).toBe(401);
    expect((await get("/openrouter/api/v1/models/user")).status).toBe(401);
    expect((await get("/openrouter/api/v1/key", "sk-mock-ok")).status).toBe(200);
    expect((await get("/zai/api/paas/v4/models", "sk-mock-ok")).status).toBe(404);
  });

  it("Command Code serves Claude models only at /messages, and wants a session id", async () => {
    const [chat, messages] = ["chat/completions", "messages"].map((p) => `/commandcode/provider/v1/${p}`);
    expect((await post(chat!, "sk-mock-ok", chatBody("gpt-mock"))).status).toBe(400);
    expect((await post(chat!, "sk-mock-ok", chatBody("claude-mock"), SESSION)).status).toBe(400);
    const body = { model: "claude-mock", max_tokens: 10, messages: [{ role: "user", content: "Hi" }] };
    const ok = await post(messages!, "sk-mock-ok", body, SESSION);
    expect(ok.status).toBe(200);
  });
});
