import { type Ctx, bearer, body, header, send, sendEvents } from "../http";
import { lastSaid, mockCompletion, mockPieces, SLOW_MS } from "../openai/openai";
import { defineRoutes } from "../routes";
import { mockAnswer, type MockCall, turnOf } from "./agent";

/**
 * Stand-in for the Claude API: GET /v1/models and POST /v1/messages (docs/ai-writing.md lists the pages).
 * The keys pick the same cases as in chat.ts. A model id that is not in the list answers 404 not_found_error.
 */
export const CLAUDE_MODELS = ["claude-mock", "claude-mock-large"];

const fail = (
  ctx: Ctx,
  status: number,
  type: string,
  message: string,
  extra: { details?: unknown; headers?: Record<string, string> } = {},
) =>
  send(
    ctx,
    status,
    { type: "error", error: { type, message, ...(extra.details ? { details: extra.details } : {}) } },
    extra.headers,
  );

function accepted(ctx: Ctx): string | null {
  const key = bearer(ctx);
  if (key?.startsWith("sk-mock-")) return key;
  fail(ctx, 401, "authentication_error", "invalid x-api-key");
  return null;
}

function versioned(ctx: Ctx): boolean {
  if (header(ctx, "anthropic-version")) return true;
  fail(ctx, 400, "invalid_request_error", "anthropic-version: header is required");
  return false;
}

type MessageBody = {
  model?: unknown;
  max_tokens?: unknown;
  system?: unknown;
  messages?: { role?: string; content?: unknown }[];
  stream?: unknown;
  tools?: unknown;
};

/** Thinking as the real API refuses it: sent back without the signature it came with. */
const brokenThinking = (messages: MessageBody["messages"]) =>
  messages?.some(
    (m) =>
      Array.isArray(m.content) &&
      m.content.some(
        (b: { type?: string; signature?: string }) => b.type === "thinking" && b.signature !== "mock",
      ),
  );

async function* messageEvents(
  key: string,
  text: string,
  calls: readonly MockCall[] = [],
): AsyncGenerator<unknown> {
  yield { type: "message_start", message: { id: "msg_mock_1", content: [], stop_reason: null } };
  yield { type: "ping" };
  yield { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } };
  yield { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "" } };
  yield { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "mock" } };
  yield { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } };
  for await (const piece of mockPieces(key, text))
    yield { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: piece } };
  if (key === "sk-mock-breaks")
    return yield { type: "error", error: { type: "overloaded_error", message: "The mock broke off." } };
  for (const [i, call] of calls.entries()) {
    const block = { type: "tool_use", id: call.id, name: call.name, input: {} };
    yield { type: "content_block_start", index: i + 2, content_block: block };
    for (const partial_json of call.input.match(/.{1,40}/gs) ?? [])
      yield { type: "content_block_delta", index: i + 2, delta: { type: "input_json_delta", partial_json } };
  }
  const stop_reason = calls.length > 0 ? "tool_use" : "end_turn";
  yield { type: "message_delta", delta: { stop_reason, stop_sequence: null } };
  yield { type: "message_stop" };
}

const unknownAtClaude = (ctx: Ctx, model: string) => fail(ctx, 404, "not_found_error", `model: ${model}`);

/** The answer to POST /messages, also used for Claude models at Command Code, which has its own unknown model error. */
export async function answerMessage(
  ctx: Ctx,
  models: readonly string[],
  unknownModel: (ctx: Ctx, model: string) => unknown = unknownAtClaude,
): Promise<void> {
  const key = accepted(ctx);
  if (!key) return;
  if (key === "sk-mock-ratelimit")
    return void fail(ctx, 429, "rate_limit_error", "Rate limited", { headers: { "retry-after": "20" } });
  if (key === "sk-mock-nocredit") return void fail(ctx, 402, "billing_error", "Billing problem");
  if (key === "sk-mock-noaccess") return void fail(ctx, 403, "permission_error", "Not allowed");
  if (key === "sk-mock-spendlimit")
    return void fail(ctx, 429, "rate_limit_error", "Spend limit reached", {
      details: { error_code: "enforced_spend_limit_reached" },
    });
  const { model, max_tokens, system, messages, stream, tools } = body<MessageBody>(ctx);
  const said = Array.isArray(tools) ? turnOf(messages ?? []).said : lastSaid(messages);
  if (typeof model !== "string" || typeof max_tokens !== "number" || typeof said !== "string")
    return void fail(ctx, 400, "invalid_request_error", "model, max_tokens and messages are required");
  if (!models.includes(model)) return void unknownModel(ctx, model);
  if (brokenThinking(messages))
    return void fail(ctx, 400, "invalid_request_error", "Invalid `signature` in `thinking` block.");
  if (stream && Array.isArray(tools)) {
    const answer = mockAnswer(turnOf(messages ?? []));
    return sendEvents(ctx, messageEvents(key, answer.text, answer.calls), { named: true });
  }
  const text = mockCompletion(typeof system === "string" ? system : "", said);
  if (stream) return sendEvents(ctx, messageEvents(key, text), { named: true });
  if (key === "sk-mock-slow") await new Promise((r) => setTimeout(r, SLOW_MS));
  send(ctx, 200, {
    id: "msg_mock_1",
    type: "message",
    role: "assistant",
    model,
    stop_reason: "end_turn",
    content: [
      { type: "thinking", thinking: "", signature: "mock" },
      { type: "text", text },
    ],
  });
}

export const anthropicApi = defineRoutes("anthropic", [
  [
    "GET",
    /^\/v1\/models$/,
    (ctx) => {
      if (!accepted(ctx) || !versioned(ctx)) return;
      send(ctx, 200, {
        data: CLAUDE_MODELS.map((id) => ({ type: "model", id, display_name: id })),
        has_more: false,
      });
    },
  ],
  ["POST", /^\/v1\/messages$/, (ctx) => versioned(ctx) && answerMessage(ctx, CLAUDE_MODELS)],
]);
