import { randomUUID } from "node:crypto";
import { type Ctx, bearer, body, header, send, sendEvents } from "../http";
import { lastSaid, mockCompletion, mockPieces, SLOW_MS } from "../openai/openai";
import { defineRoutes, type RouteTable } from "../routes";
import { mockAnswer, type MockCall, turnOf } from "./agent";
import { answerMessage } from "./anthropic";
import { MOCK_PICTURE } from "./picture";

/**
 * Stand-ins for the providers with an OpenAI-style chat API: DeepSeek, GLM (Z.ai), Command Code and OpenRouter.
 * Paths, error bodies and codes follow each provider's reference (docs/ai-writing.md lists the pages).
 * The key decides the behaviour, the same way for each of them:
 *   sk-mock-...            accepted
 *   sk-mock-slow           accepted, answers after SLOW_MS; a stream stops for that long after its first word
 *   sk-mock-breaks         accepted, but a stream ends with an error after its first word
 *   sk-mock-ratelimit      accepted, but answers with the provider's rate limit error
 *   sk-mock-nocredit       accepted, but answers with the provider's error for an account without credit
 *   sk-mock-noaccess       accepted, but answers with the provider's error for a plan or key that may not do this
 *   anything else          the provider's error for a wrong key
 * A model id of `missing-model`, or one that is not in the list, answers with the provider's unknown model error.
 */
export const CHAT_MODELS = {
  deepseek: ["deepseek-mock-flash", "deepseek-mock-pro"],
  zai: ["glm-5.4", "glm-4.6"],
  commandcode: ["claude-mock", "gpt-mock"],
  openrouter: ["anthropic/claude-mock", "~openai/gpt-mock-latest"],
} as const;

/** OpenRouter keeps its picture models in a list of their own. `vector` answers with an SVG, as some of the real ones do. */
export const OPENROUTER_IMAGE_MODELS = ["mock/picture", "mock/vector"];

type Service = keyof typeof CHAT_MODELS;
type Problem = "key" | "ratelimit" | "nocredit" | "noaccess" | "model" | "invalid";

const zai = (status: number, code: string, message: string) => ({
  status,
  body: { error: { code, message } },
});
const openai = (status: number, type: string, code: string, message: string) => ({
  status,
  body: { error: { message, type, param: null, code } },
});
const router = (code: number, error_type: string, message: string) => ({
  status: code,
  body: { error: { code, message, metadata: { error_type } } },
});

const ERRORS: Record<Service, Record<Problem, { status: number; body: unknown }>> = {
  deepseek: {
    key: openai(401, "authentication_error", "invalid_request_error", "Authentication Fails"),
    ratelimit: openai(429, "rate_limit_error", "rate_limit_reached", "Rate Limit Reached"),
    nocredit: openai(402, "unknown_error", "invalid_request_error", "Insufficient Balance"),
    noaccess: openai(403, "permission_error", "invalid_request_error", "Not allowed"),
    model: openai(400, "invalid_request_error", "invalid_request_error", "Model Not Exist"),
    invalid: openai(422, "invalid_request_error", "invalid_request_error", "Invalid Parameters"),
  },
  zai: {
    key: zai(401, "1000", "Authentication Failed"),
    ratelimit: zai(429, "1302", "Rate limit reached for requests"),
    nocredit: zai(429, "1113", "Insufficient balance or no resource package. Please recharge."),
    noaccess: zai(403, "1220", "You do not have permission to access this model"),
    model: zai(400, "1211", "Unknown Model, please check the model code."),
    invalid: zai(400, "1210", "Invalid API parameter"),
  },
  commandcode: {
    key: openai(401, "authentication_error", "UNAUTHORIZED", "Invalid API key"),
    ratelimit: openai(429, "rate_limit_error", "rate_limit_exceeded", "Too many requests"),
    nocredit: openai(402, "billing_error", "insufficient_credits", "Insufficient credits"),
    noaccess: openai(403, "permission_error", "upgrade_required", "This plan has no API access"),
    model: openai(400, "invalid_request_error", "unsupported_model", "Unsupported model"),
    invalid: openai(
      400,
      "invalid_request_error",
      "session_id_required",
      "CommandCode-Session-Id is required",
    ),
  },
  openrouter: {
    key: router(401, "authentication", "User not found."),
    ratelimit: router(429, "rate_limit_exceeded", "Rate limit exceeded"),
    nocredit: router(402, "payment_required", "Insufficient credits"),
    noaccess: router(403, "permission_denied", "Key limit exceeded"),
    model: router(404, "not_found", "No endpoints found"),
    invalid: router(400, "invalid_request", "Invalid request"),
  },
};

function fail(ctx: Ctx, service: Service, problem: Problem): void {
  const { status, body: payload } = ERRORS[service][problem];
  send(ctx, status, payload, problem === "ratelimit" ? { "retry-after": "20" } : {});
}

function accepted(ctx: Ctx, service: Service): string | null {
  const key = bearer(ctx);
  if (key?.startsWith("sk-mock-")) return key;
  fail(ctx, service, "key");
  return null;
}

type ChatBody = {
  model?: unknown;
  messages?: { role?: string; content?: unknown }[];
  stream?: unknown;
  tools?: unknown;
};

async function* chatChunks(
  key: string,
  text: string,
  calls: readonly MockCall[] = [],
): AsyncGenerator<unknown> {
  const chunk = (delta: unknown, finish_reason: string | null = null) => ({
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta, finish_reason }],
  });
  yield chunk({ role: "assistant", content: "" });
  yield chunk({ reasoning_content: "The mock thinks about it." });
  for await (const content of mockPieces(key, text)) yield chunk({ content });
  if (key === "sk-mock-breaks")
    yield { ...chunk({ content: "" }, "error"), error: { code: 502, message: "The mock broke off." } };
  else {
    for (const [index, { id, name, input }] of calls.entries()) {
      yield chunk({ tool_calls: [{ index, id, type: "function", function: { name, arguments: "" } }] });
      for (const piece of input.match(/.{1,40}/gs) ?? [])
        yield chunk({ tool_calls: [{ index, function: { arguments: piece } }] });
    }
    yield chunk({ content: "" }, calls.length > 0 ? "tool_calls" : "stop");
  }
}

async function answerChat(ctx: Ctx, service: Service): Promise<void> {
  const key = accepted(ctx, service);
  if (!key) return;
  if (service === "commandcode" && !/^[0-9a-f-]{36}$/.test(header(ctx, "commandcode-session-id") ?? ""))
    return fail(ctx, service, "invalid");
  for (const problem of ["ratelimit", "nocredit", "noaccess"] as const)
    if (key === `sk-mock-${problem}`) return fail(ctx, service, problem);
  const { model, messages, stream, tools } = body<ChatBody>(ctx);
  const system = messages?.find((m) => m.role === "system")?.content;
  const user = Array.isArray(tools) ? turnOf(messages ?? []).said : lastSaid(messages);
  if (typeof model !== "string" || typeof user !== "string") return fail(ctx, service, "invalid");
  // Command Code serves Claude models only at /messages.
  if (
    !(CHAT_MODELS[service] as readonly string[]).includes(model) ||
    (service === "commandcode" && model.startsWith("claude-"))
  )
    return fail(ctx, service, "model");
  if (stream && Array.isArray(tools)) {
    // DeepSeek refuses an earlier call whose thinking was left out.
    const lost = messages?.some((m) => "tool_calls" in m && !("reasoning_content" in m));
    if (service === "deepseek" && lost) return fail(ctx, service, "invalid");
    const answer = mockAnswer(turnOf(messages ?? []));
    return sendEvents(ctx, chatChunks(key, answer.text, answer.calls), { end: "data: [DONE]\n\n" });
  }
  const text = mockCompletion(typeof system === "string" ? system : "", user);
  if (stream) return sendEvents(ctx, chatChunks(key, text), { end: "data: [DONE]\n\n" });
  if (key === "sk-mock-slow") await new Promise((r) => setTimeout(r, SLOW_MS));
  send(ctx, 200, {
    id: `chatcmpl-${randomUUID()}`,
    object: "chat.completion",
    model,
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: {
          role: "assistant",
          reasoning_content: "The mock thinks about it.",
          content: text,
        },
      },
    ],
  });
}

const list = (ctx: Ctx, service: Service) =>
  send(ctx, 200, {
    object: "list",
    data: CHAT_MODELS[service].map((id) => ({ id, object: "model" })),
  });

const chat = (service: Service, path: RegExp): RouteTable[number] => [
  "POST",
  path,
  (ctx) => answerChat(ctx, service),
];

export const deepseekApi = defineRoutes("deepseek", [
  ["GET", /^\/models$/, (ctx) => accepted(ctx, "deepseek") && list(ctx, "deepseek")],
  chat("deepseek", /^\/chat\/completions$/),
]);

/** Z.ai documents no way to list models, so there is none here either. */
export const zaiApi = defineRoutes("zai", [chat("zai", /^\/api\/paas\/v4\/chat\/completions$/)]);

export const commandcodeApi = defineRoutes("commandcode", [
  // Public at the real service too: it answers without a key, so it cannot check one.
  ["GET", /^\/provider\/v1\/models$/, (ctx) => list(ctx, "commandcode")],
  chat("commandcode", /^\/provider\/v1\/chat\/completions$/),
  [
    "POST",
    /^\/provider\/v1\/messages$/,
    async (ctx) => {
      const key = accepted(ctx, "commandcode");
      if (!key) return;
      if (!header(ctx, "commandcode-session-id")) return fail(ctx, "commandcode", "invalid");
      // The Anthropic error shape has no code for an unknown model there, only a type.
      await answerMessage(ctx, ["claude-mock"], (c) =>
        send(c, 400, {
          type: "error",
          error: { type: "invalid_request_error", message: "Unsupported model" },
        }),
      );
    },
  ],
]);

export const openrouterApi = defineRoutes("openrouter", [
  [
    "GET",
    /^\/api\/v1\/key$/,
    (ctx) => accepted(ctx, "openrouter") && send(ctx, 200, { data: { label: "mock" } }),
  ],
  // The full list is public at the real service; only this one belongs to a key.
  ["GET", /^\/api\/v1\/models\/user$/, (ctx) => accepted(ctx, "openrouter") && list(ctx, "openrouter")],
  chat("openrouter", /^\/api\/v1\/chat\/completions$/),
  [
    "GET",
    /^\/api\/v1\/images\/models$/,
    (ctx) => send(ctx, 200, { data: OPENROUTER_IMAGE_MODELS.map((id) => ({ id })) }),
  ],
  [
    "POST",
    /^\/api\/v1\/images$/,
    (ctx) => {
      const key = accepted(ctx, "openrouter");
      if (!key) return;
      for (const problem of ["ratelimit", "nocredit", "noaccess"] as const)
        if (key === `sk-mock-${problem}`) return fail(ctx, "openrouter", problem);
      const { model, prompt } = body<{ model?: unknown; prompt?: unknown }>(ctx);
      if (typeof model !== "string" || typeof prompt !== "string") return fail(ctx, "openrouter", "invalid");
      if (!OPENROUTER_IMAGE_MODELS.includes(model)) return fail(ctx, "openrouter", "model");
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>');
      send(ctx, 200, {
        created: 1_700_000_000,
        data: [
          model === "mock/vector"
            ? { b64_json: svg.toString("base64"), media_type: "image/svg+xml" }
            : { b64_json: MOCK_PICTURE, media_type: "image/png" },
        ],
      });
    },
  ],
]);
