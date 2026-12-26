import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMockServer } from "../testing";

let mock: Awaited<ReturnType<typeof startMockServer>>;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
});
afterAll(() => mock.close());

const call = (path: string, key: string | null, init: RequestInit = {}) =>
  fetch(`${mock.url}/openai/v1${path}`, {
    ...init,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" },
  });
const respond = (key: string, input: string, extra: Record<string, unknown> = {}) =>
  call("/responses", key, { method: "POST", body: JSON.stringify({ model: "mock-model", input, ...extra }) });

describe("OpenAI-compatible mock", () => {
  it("lists models for an accepted key", async () => {
    const res = await call("/models", "sk-mock-ok");
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.object).toBe("list");
    expect(json.data.map((m: { id: string }) => m.id)).toContain("mock-model");
  });

  it("rejects a missing or foreign key with the invalid_api_key error", async () => {
    for (const key of [null, "sk-real-looking"]) {
      const res = await call("/models", key);
      expect(res.status).toBe(401);
      expect(((await res.json()) as any).error.code).toBe("invalid_api_key");
    }
  });

  it("answers a response with an output_text part after a reasoning item", async () => {
    const res = await respond("sk-mock-ok", "Hello there", { instructions: "Rewrite" });
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    const message = json.output.find((o: { type: string }) => o.type === "message");
    expect(message.content[0]).toMatchObject({ type: "output_text", text: "Suggestion: Hello there" });
  });

  it("shortens when the instruction asks for it", async () => {
    const res = await respond("sk-mock-ok", "one two three four", { instructions: "Shorten this" });
    const json = (await res.json()) as any;
    expect(json.output[1].content[0].text).toBe("one two");
  });

  it("answers with a title, a description and a text when a blog post is asked for", async () => {
    const res = await respond("sk-mock-ok", "Count stock before a sale\n\nApp: Gridora", {
      instructions: 'Write a post. Start with a line "Title: " and the title. Keep sentences shorter.',
    });
    const json = (await res.json()) as any;
    expect(json.output[1].content[0].text).toBe(
      "Title: Count stock before a sale\nDescription: Suggestion for: Count stock before a sale\n\n" +
        "Suggestion: Count stock before a sale\n\nApp: Gridora",
    );
  });

  it("answers 400, 404 and 429 for the failure cases", async () => {
    expect((await call("/responses", "sk-mock-ok", { method: "POST", body: "{}" })).status).toBe(400);
    const missing = await call("/responses", "sk-mock-ok", {
      method: "POST",
      body: JSON.stringify({ model: "missing-model", input: "x" }),
    });
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as any).error.code).toBe("model_not_found");
    const limited = await respond("sk-mock-ratelimit", "x");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("20");
  });

  it("answers late for the slow key", async () => {
    const started = Date.now();
    const res = await respond("sk-mock-slow", "x");
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(3900);
  });
});
