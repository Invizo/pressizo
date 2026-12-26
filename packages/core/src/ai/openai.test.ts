import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { listRequests } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import type { AiMessage } from "./instructions";
import { AiError } from "./provider";
import { createOpenAiProvider } from "./openai";
import { cleanKey } from "./key";

let mock: Awaited<ReturnType<typeof startMockServer>>;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
});
afterAll(() => mock.close());
beforeEach(() => resetAll());

const said = (text: string): AiMessage[] => [{ role: "user", text }];
const provider = (extra: Partial<Parameters<typeof createOpenAiProvider>[0]> = {}) =>
  createOpenAiProvider({ name: "OpenAI", baseUrl: `${mock.url}/openai/v1`, ...extra });

async function fails(promise: Promise<unknown>): Promise<AiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AiError);
    return error as AiError;
  }
  throw new Error("expected the call to fail");
}

describe("OpenAI provider", () => {
  it("accepts a working key and lists model ids", async () => {
    await expect(provider().check("sk-mock-ok")).resolves.toBeUndefined();
    expect(await provider().listModels!("sk-mock-ok")).toEqual([
      "mock-image-model",
      "mock-model",
      "mock-model-large",
    ]);
  });

  it("sends the instruction as top-level instructions and the text as input, with the model from the caller", async () => {
    const text = await provider().complete({
      credential: "sk-mock-ok",
      model: "mock-model",
      instruction: "Rewrite the text.",
      messages: said("Hello there"),
    });
    expect(text).toBe("Suggestion: Hello there");
    const sent = listRequests({ service: "openai" }).find((r) => r.path === "/v1/responses")!;
    expect(sent.body).toEqual({
      model: "mock-model",
      instructions: "Rewrite the text.",
      input: "Hello there",
      store: false,
    });
    expect(sent.headers.authorization).toBe("Bearer [redacted]");
  });

  it("reports a rejected key as invalid_key without the key in the message", async () => {
    const error = await fails(provider().check("sk-wrong-key-123456"));
    expect(error.kind).toBe("invalid_key");
    expect(error.message).not.toContain("sk-wrong-key-123456");
    expect(JSON.stringify(error)).not.toContain("sk-wrong-key-123456");
  });

  it("maps 429 to rate_limited with the wait", async () => {
    const error = await fails(
      provider().complete({
        credential: "sk-mock-ratelimit",
        model: "mock-model",
        instruction: "x",
        messages: said("y"),
      }),
    );
    expect(error).toMatchObject({ kind: "rate_limited", retryAfterSeconds: 20 });
  });

  it("maps an unknown model to model_unavailable", async () => {
    const error = await fails(
      provider().complete({
        credential: "sk-mock-ok",
        model: "missing-model",
        instruction: "x",
        messages: said("y"),
      }),
    );
    expect(error.kind).toBe("model_unavailable");
  });

  it("times out a slow provider", async () => {
    const error = await fails(
      provider({ timeoutMs: 300 }).complete({
        credential: "sk-mock-slow",
        model: "mock-model",
        instruction: "x",
        messages: said("y"),
      }),
    );
    expect(error.kind).toBe("timeout");
  });

  it("reports an unreachable host and keeps the key out of the message", async () => {
    const error = await fails(
      createOpenAiProvider({ name: "OpenAI", baseUrl: "http://127.0.0.1:1/v1" }).check("sk-mock-secretvalue"),
    );
    expect(error.kind).toBe("unreachable");
    expect(JSON.stringify(error)).not.toContain("sk-mock-secretvalue");
    expect(String((error as { cause?: unknown }).cause ?? "")).not.toContain("sk-mock-secretvalue");
  });

  it("maps a server error to unreachable and an empty answer to empty", async () => {
    const down = createOpenAiProvider({
      name: "OpenAI",
      baseUrl: `${mock.url}/openai/v1`,
      fetch: async () => new Response("<html>bad gateway</html>", { status: 502 }),
    });
    expect((await fails(down.check("sk-mock-ok"))).kind).toBe("unreachable");
    const empty = createOpenAiProvider({
      name: "OpenAI",
      baseUrl: `${mock.url}/openai/v1`,
      fetch: async () => Response.json({ output: [{ type: "reasoning" }] }),
    });
    expect(
      (
        await fails(
          empty.complete({ credential: "sk-mock-ok", model: "m", instruction: "x", messages: said("y") }),
        )
      ).kind,
    ).toBe("empty");
  });

  it("joins every output_text part of every message item", async () => {
    const p = createOpenAiProvider({
      name: "OpenAI",
      baseUrl: "http://example.invalid/v1",
      fetch: async () =>
        Response.json({
          output: [
            { type: "message", content: [{ type: "output_text", text: "One" }, { type: "refusal" }] },
            { type: "message", content: [{ type: "output_text", text: "Two" }] },
          ],
        }),
    });
    expect(await p.complete({ credential: "sk-a", model: "m", instruction: "x", messages: said("y") })).toBe(
      "One\nTwo",
    );
  });

  it("never follows a redirect with the key", async () => {
    let seen = "";
    const p = createOpenAiProvider({
      name: "OpenAI",
      baseUrl: "http://example.invalid/v1",
      fetch: async (_url, init) => {
        seen = String(init?.redirect);
        return new Response(null, { status: 302, headers: { location: "http://elsewhere.invalid/" } });
      },
    });
    expect((await fails(p.check("sk-a"))).kind).toBe("unreachable");
    expect(seen).toBe("manual");
  });
});

describe("cleanKey", () => {
  it("trims, and refuses empty, spaced or control-character keys", () => {
    expect(cleanKey("  sk-abc123  ")).toBe("sk-abc123");
    for (const bad of ["", "   ", "sk abc", "sk-abc\ndef", "sk-\u0000abc", "x".repeat(401)]) {
      expect(cleanKey(bad)).toBeNull();
    }
  });
});
