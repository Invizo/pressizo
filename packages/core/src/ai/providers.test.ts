import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { listRequests, resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import { AI_PROVIDER_IDS, AI_PROVIDERS, isAiProviderId, type AiProviderId } from "./catalogue";
import type { AiMessage } from "./instructions";
import { AI_ERROR_MESSAGES, AiError, type AiErrorKind, type AiProvider } from "./provider";
import { createAiProviders } from "./providers";

let mock: Awaited<ReturnType<typeof startMockServer>>;
let providers: Record<AiProviderId, AiProvider>;

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  providers = createAiProviders(mockAiUrls(mock.url));
});
afterAll(() => mock.close());
beforeEach(() => resetAll());

const MODEL: Record<AiProviderId, string> = {
  anthropic: "claude-mock",
  openai: "mock-model",
  deepseek: "deepseek-mock-flash",
  glm: "glm-5.4",
  commandcode: "gpt-mock",
  openrouter: "anthropic/claude-mock",
};
const said = (text: string): AiMessage[] => [{ role: "user", text }];
const ask = (id: AiProviderId, credential: string, model = MODEL[id]) =>
  providers[id].complete({
    credential,
    model,
    instruction: "Rewrite the text.",
    messages: said("Hello there"),
  });

/** One provider with an answer made up in the test, for cases the mock server does not have. */
const answering = (id: AiProviderId, make: () => Response, seen?: { url?: string; init?: RequestInit }) =>
  createAiProviders(mockAiUrls("http://example.invalid"), {
    fetch: async (url, init) => {
      if (seen) Object.assign(seen, { url: String(url), init });
      return make();
    },
  })[id];

async function fails(promise: Promise<unknown>): Promise<AiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AiError);
  return error as AiError;
}
const kindOf = async (promise: Promise<unknown>) => (await fails(promise)).kind;

describe("the providers a person can choose", () => {
  it("are the six the Studio offers, each with its own words", () => {
    expect(AI_PROVIDER_IDS).toEqual(["anthropic", "openai", "deepseek", "glm", "commandcode", "openrouter"]);
    expect(new Set(AI_PROVIDER_IDS.map((id) => AI_PROVIDERS[id].name)).size).toBe(6);
    for (const id of AI_PROVIDER_IDS) {
      expect(AI_PROVIDERS[id].keyLabel).toMatch(/ API key$/);
      expect(AI_PROVIDERS[id].keyPage).toMatch(/^https:\/\//);
    }
  });

  it("does not take a name from an object for a provider", () => {
    expect(isAiProviderId("glm")).toBe(true);
    for (const bad of ["constructor", "toString", "", "OpenAI", null, 3])
      expect(isAiProviderId(bad)).toBe(false);
  });
});

describe.each(AI_PROVIDER_IDS)("%s", (id) => {
  const name = AI_PROVIDERS[id].name;

  it("accepts a working key and refuses a wrong one, without the key in the error", async () => {
    await expect(providers[id].check("sk-mock-ok")).resolves.toBeUndefined();
    const error = await fails(providers[id].check("wrong-key-123456"));
    expect(error.kind).toBe("invalid_key");
    expect(JSON.stringify(error) + error.message).not.toContain("wrong-key-123456");
  });

  it("returns only the answer's text", async () => {
    expect(await ask(id, "sk-mock-ok")).toBe("Suggestion: Hello there");
  });

  it.each<[string, AiErrorKind]>([
    ["wrong-key", "invalid_key"],
    ["sk-mock-nocredit", "no_credit"],
    ["sk-mock-ratelimit", "rate_limited"],
    ["sk-mock-noaccess", "not_allowed"],
  ])("answers the key %s with %s, naming the provider", async (key, kind) => {
    const error = await fails(ask(id, key));
    expect(error.kind).toBe(kind);
    expect(error.message).toBe(AI_ERROR_MESSAGES[kind](name));
    expect(error.message).toContain(name);
    expect(error.retryAfterSeconds).toBe(kind === "rate_limited" ? 20 : undefined);
  });

  it("says so when the model does not exist", async () => {
    expect(await kindOf(ask(id, "sk-mock-ok", "missing-model"))).toBe("model_unavailable");
  });

  it("never follows a redirect with the key", async () => {
    const seen: { init?: RequestInit } = {};
    const provider = answering(
      id,
      () => new Response(null, { status: 302, headers: { location: "http://elsewhere.invalid/" } }),
      seen,
    );
    expect(await kindOf(provider.check("sk-a"))).toBe("unreachable");
    expect(seen.init?.redirect).toBe("manual");
  });

  it("tells a slow answer from a provider that is down, also when only the body is slow", async () => {
    const slow = createAiProviders(mockAiUrls(mock.url), { timeoutMs: 200 })[id];
    const request = { credential: "sk-mock-slow", model: MODEL[id], instruction: "x", messages: said("y") };
    expect(await kindOf(slow.complete(request))).toBe("timeout");
    // DeepSeek and OpenRouter answer 200 at once and send blank lines until the text is ready.
    const waiting = createAiProviders(mockAiUrls("http://example.invalid"), {
      timeoutMs: 100,
      fetch: async (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("\n\n"));
              init?.signal?.addEventListener("abort", () => controller.error(init.signal!.reason));
            },
          }),
        ),
    })[id];
    expect(await kindOf(waiting.complete(request))).toBe("timeout");
    expect(await kindOf(answering(id, () => new Response("<html>", { status: 502 })).complete(request))).toBe(
      "unreachable",
    );
    const nobody = createAiProviders(mockAiUrls("http://127.0.0.1:1"))[id];
    expect(await kindOf(nobody.check("sk-a"))).toBe("unreachable");
  });

  it("reports an answer without text as empty", async () => {
    const provider = answering(id, () => Response.json({}));
    expect(
      await kindOf(
        provider.complete({ credential: "k", model: MODEL[id], instruction: "x", messages: said("y") }),
      ),
    ).toBe("empty");
  });
});

describe("what is sent", () => {
  const sent = (service: string) => listRequests({ service }).at(-1)!;

  it("to Claude: a message with the instruction as system and room for the answer", async () => {
    await ask("anthropic", "sk-mock-ok");
    expect(sent("anthropic")).toMatchObject({
      path: "/v1/messages",
      headers: { "anthropic-version": "2026-10-21", authorization: "Bearer [redacted]" },
      body: {
        model: "claude-mock",
        max_tokens: 16_000,
        system: "Rewrite the text.",
        messages: [{ role: "user", content: "Hello there" }],
      },
    });
  });

  it.each([
    ["deepseek", "deepseek", "/chat/completions", { reasoning_effort: "low" }],
    ["glm", "zai", "/api/paas/v4/chat/completions", { reasoning_effort: "low" }],
    ["commandcode", "commandcode", "/provider/v1/chat/completions", {}],
    ["openrouter", "openrouter", "/api/v1/chat/completions", {}],
  ] as const)(
    "to %s: a chat with the instruction and the text, and nothing else",
    async (id, service, path, extra) => {
      await ask(id, "sk-mock-ok");
      expect(sent(service).path).toBe(path);
      expect(sent(service).body).toEqual({
        model: MODEL[id],
        messages: [
          { role: "system", content: "Rewrite the text." },
          { role: "user", content: "Hello there" },
        ],
        stream: false,
        ...extra,
      });
    },
  );

  it("to an older GLM model: no effort setting, which only GLM-5.2 and later take", async () => {
    await ask("glm", "sk-mock-ok", "glm-4.6");
    expect(sent("zai").body).not.toHaveProperty("reasoning_effort");
  });

  it("to Command Code: Claude models as messages, and a new session id for every suggestion", async () => {
    expect(await ask("commandcode", "sk-mock-ok", "claude-mock")).toBe("Suggestion: Hello there");
    const first = sent("commandcode");
    expect(first.path).toBe("/provider/v1/messages");
    await ask("commandcode", "sk-mock-ok");
    const second = sent("commandcode");
    expect(first.headers["commandcode-session-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.headers["commandcode-session-id"]).not.toBe(first.headers["commandcode-session-id"]);
    expect(await kindOf(ask("commandcode", "sk-mock-ok", "claude-missing"))).toBe("model_unavailable");
  });
});

describe("model lists", () => {
  it("come from the provider, sorted; GLM has none", async () => {
    const lists = await Promise.all(AI_PROVIDER_IDS.map((id) => providers[id].listModels?.("sk-mock-ok")));
    expect(lists).toEqual([
      ["claude-mock", "claude-mock-large"],
      ["mock-image-model", "mock-model", "mock-model-large"],
      ["deepseek-mock-flash", "deepseek-mock-pro"],
      undefined,
      ["claude-mock", "gpt-mock"],
      ["anthropic/claude-mock", "~openai/gpt-mock-latest"],
    ]);
  });
});

describe("errors the providers word in their own way", () => {
  const request = { credential: "k", model: "glm-5.4", instruction: "x", messages: said("y") };
  const error = (status: number, body: unknown) => () => Response.json(body, { status });

  it.each<[AiProviderId, number, unknown, AiErrorKind]>([
    [
      "anthropic",
      429,
      { error: { type: "rate_limit_error", details: { error_code: "contract_spend_limit_reached" } } },
      "no_credit",
    ],
    ["anthropic", 529, { error: { type: "overloaded_error" } }, "unreachable"],
    ["anthropic", 504, { error: { type: "timeout_error" } }, "timeout"],
    ["openai", 429, { error: { code: "project_spend_limit_exceeded" } }, "no_credit"],
    ["openai", 429, { error: { code: null, type: "insufficient_quota" } }, "no_credit"],
    ["glm", 429, { error: { code: "1308" } }, "no_credit"],
    ["glm", 429, { error: { code: "1305" } }, "rate_limited"],
    ["glm", 429, { error: { code: "1315" } }, "invalid_key"],
    ["glm", 429, { error: { code: "1311" } }, "model_unavailable"],
    ["glm", 400, { error: { code: "1301" } }, "rejected"],
    ["commandcode", 403, { error: { code: "content_policy_refused" } }, "rejected"],
    ["commandcode", 403, { error: { code: "model_region_unavailable" } }, "model_unavailable"],
    [
      "openrouter",
      403,
      { error: { code: 403, metadata: { error_type: "content_policy_violation" } } },
      "rejected",
    ],
    ["deepseek", 418, { error: { code: "constructor" } }, "rejected"],
  ])("%s %i %j is %s", async (id, status, body, kind) => {
    expect(await kindOf(answering(id, error(status, body)).complete(request))).toBe(kind);
  });

  it("finds an OpenRouter error inside a 200 answer", async () => {
    const top = answering("openrouter", error(200, { error: { code: 402, message: "secret wording" } }));
    const failed = await fails(top.complete(request));
    expect(failed.kind).toBe("no_credit");
    expect(failed.message).not.toContain("secret wording");
    const inChoice = {
      choices: [{ finish_reason: "error", error: { code: 502 }, message: { content: "Half" } }],
    };
    expect(await kindOf(answering("openrouter", error(200, inChoice)).complete(request))).toBe("unreachable");
  });

  it.each<[AiProviderId, unknown, AiErrorKind]>([
    ["anthropic", { stop_reason: "max_tokens", content: [{ type: "text", text: "Half" }] }, "cut_off"],
    ["anthropic", { stop_reason: "refusal", content: [{ type: "text", text: "No" }] }, "rejected"],
    [
      "openai",
      { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] },
      "cut_off",
    ],
    [
      "openai",
      { status: "incomplete", incomplete_details: { reason: "content_filter" }, output: [] },
      "rejected",
    ],
    ["deepseek", { choices: [{ finish_reason: "length", message: { content: "Half" } }] }, "cut_off"],
    ["glm", { choices: [{ finish_reason: "sensitive", message: { content: "" } }] }, "rejected"],
    ["glm", { choices: [{ finish_reason: "network_error", message: { content: "" } }] }, "unreachable"],
    [
      "openrouter",
      { choices: [{ finish_reason: "content_filter", message: { content: null } }] },
      "rejected",
    ],
  ])("%s: an answer that did not finish is not offered as a suggestion (%j)", async (id, body, kind) => {
    expect(await kindOf(answering(id, () => Response.json(body)).complete(request))).toBe(kind);
  });
});

describe("an answer in pieces", () => {
  const CHAT: AiMessage[] = [
    { role: "user", text: "Hello there" },
    { role: "assistant", text: "Hi there" },
    { role: "user", text: "Now a friendlier one" },
  ];
  const start = (
    id: AiProviderId,
    credential: string,
    messages = said("Hello there"),
    signal?: AbortSignal,
  ) =>
    providers[id].stream({
      credential,
      model: MODEL[id],
      instruction: "Rewrite the text.",
      messages,
      signal,
    });
  /** Every piece, and the error it ended with. */
  async function read(pieces: AsyncIterable<string>): Promise<{ pieces: string[]; kind?: AiErrorKind }> {
    const seen: string[] = [];
    try {
      for await (const piece of pieces) seen.push(piece);
    } catch (error) {
      expect(error).toBeInstanceOf(AiError);
      return { pieces: seen, kind: (error as AiError).kind };
    }
    return { pieces: seen };
  }
  /** An answer with these lines as its whole body, cut into chunks in awkward places. */
  const events = (id: AiProviderId, body: string) =>
    answering(id, () => {
      const bytes = new TextEncoder().encode(body);
      return new Response(
        new ReadableStream({
          start(controller) {
            for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
            controller.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }).stream({ credential: "k", model: MODEL[id], instruction: "x", messages: said("y") });
  const data = (...lines: unknown[]) => lines.map((l) => `data: ${JSON.stringify(l)}\r\n\r\n`).join("");

  it.each(AI_PROVIDER_IDS)("%s: comes word by word, without the model's thinking", async (id) => {
    expect(await read(start(id, "sk-mock-ok"))).toEqual({ pieces: ["Suggestion:", " Hello", " there"] });
  });

  it.each(AI_PROVIDER_IDS)("%s: a chat carries the earlier messages in order", async (id) => {
    expect((await read(start(id, "sk-mock-ok", CHAT))).pieces.join("")).toBe(
      "Suggestion: Now a friendlier one",
    );
    const body = listRequests({}).at(-1)!.body as { input?: unknown; messages?: { role: string }[] };
    const sent = (
      id === "openai" ? body.input : body.messages!.filter((m) => m.role !== "system")
    ) as unknown[];
    expect(sent).toEqual(CHAT.map(({ role, text }) => ({ role, content: text })));
  });

  it.each(AI_PROVIDER_IDS)(
    "%s: a failure before or after the first word is an error in our words",
    async (id) => {
      expect(await read(start(id, "wrong-key"))).toEqual({ pieces: [], kind: "invalid_key" });
      expect(await read(start(id, "sk-mock-ratelimit"))).toEqual({ pieces: [], kind: "rate_limited" });
      expect(await read(start(id, "sk-mock-breaks"))).toEqual({
        pieces: ["Suggestion:"],
        kind: "unreachable",
      });
      const missing = {
        credential: "sk-mock-ok",
        model: "missing-model",
        instruction: "x",
        messages: said("y"),
      };
      expect(await read(providers[id].stream(missing))).toEqual({ pieces: [], kind: "model_unavailable" });
    },
  );

  it.each(AI_PROVIDER_IDS)(
    "%s: an answer that just ends is not whole, and one without text is empty",
    async (id) => {
      expect(await read(events(id, ": keep-alive\n\n"))).toEqual({ pieces: [], kind: "unreachable" });
      const end =
        id === "anthropic"
          ? { type: "message_stop" }
          : id === "openai"
            ? { type: "response.completed" }
            : { choices: [{ delta: { content: "" }, finish_reason: "stop" }] };
      expect(await read(events(id, data(end)))).toEqual({ pieces: [], kind: "empty" });
    },
  );

  it("keeps characters whole that arrive in two chunks", async () => {
    const line = (content: string) => ({ choices: [{ delta: { content }, finish_reason: null }] });
    const body = data(line("Größe "), line("🚚 "), line("ok"), {
      choices: [{ delta: {}, finish_reason: "stop" }],
    });
    expect((await read(events("deepseek", `${body}data: [DONE]`))).pieces.join("")).toBe("Größe 🚚 ok");
  });

  it.each<[AiProviderId, unknown, AiErrorKind]>([
    ["anthropic", { type: "message_delta", delta: { stop_reason: "max_tokens" } }, "cut_off"],
    ["anthropic", { type: "message_delta", delta: { stop_reason: "refusal" } }, "rejected"],
    ["anthropic", { type: "error", error: { type: "rate_limit_error" } }, "rate_limited"],
    [
      "openai",
      { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } },
      "cut_off",
    ],
    [
      "openai",
      { type: "response.failed", response: { error: { code: "rate_limit_exceeded" } } },
      "rate_limited",
    ],
    ["deepseek", { choices: [{ delta: {}, finish_reason: "length" }] }, "cut_off"],
    ["glm", { choices: [{ delta: {}, finish_reason: "sensitive" }] }, "rejected"],
    ["openrouter", { error: { code: 402 }, choices: [{ delta: {}, finish_reason: "error" }] }, "no_credit"],
  ])("%s: %j ends it with %s", async (id, event, kind) => {
    expect((await read(events(id, data(event)))).kind).toBe(kind);
  });

  it("asks OpenAI again for the whole answer when the account may not stream the model", async () => {
    const bodies: { stream?: boolean }[] = [];
    const provider = createAiProviders(mockAiUrls("http://example.invalid"), {
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { stream?: boolean };
        bodies.push(body);
        return body.stream
          ? Response.json({ error: { code: "unsupported_value", param: "stream" } }, { status: 400 })
          : Response.json({
              output: [{ type: "message", content: [{ type: "output_text", text: "All of it" }] }],
            });
      },
    }).openai;
    const call = { credential: "k", model: "m", instruction: "x", messages: said("y") };
    expect(await read(provider.stream(call))).toEqual({ pieces: ["All of it"] });
    expect(bodies.map((b) => b.stream)).toEqual([true, undefined]);
  });

  it("hangs up on the provider when the person stops", async () => {
    let hungUp = false;
    const provider = createAiProviders(mockAiUrls("http://example.invalid"), {
      fetch: async (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  data({ choices: [{ delta: { content: "One" }, finish_reason: null }] }),
                ),
              );
              init?.signal?.addEventListener("abort", () => {
                hungUp = true;
                controller.error(init.signal!.reason);
              });
            },
          }),
        ),
    }).deepseek;
    const stop = new AbortController();
    const seen: string[] = [];
    const call = { credential: "k", model: "m", instruction: "x", messages: said("y"), signal: stop.signal };
    await expect(
      (async () => {
        for await (const piece of provider.stream(call)) {
          seen.push(piece);
          stop.abort();
        }
      })(),
    ).rejects.toBeInstanceOf(AiError);
    expect(seen).toEqual(["One"]);
    expect(hungUp).toBe(true);
  });

  it("gives up when only empty lines come", async () => {
    const provider = createAiProviders(mockAiUrls("http://example.invalid"), {
      timeoutMs: 100,
      fetch: async (_url, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              const beat = setInterval(() => controller.enqueue(new TextEncoder().encode(": wait\n\n")), 20);
              init?.signal?.addEventListener("abort", () => {
                clearInterval(beat);
                controller.error(init.signal!.reason);
              });
            },
          }),
        ),
    }).openrouter;
    const call = { credential: "k", model: "m", instruction: "x", messages: said("y") };
    expect(await read(provider.stream(call))).toEqual({ pieces: [], kind: "timeout" });
  });
});
