import { mockAnswer, type MockCall, refusesPicture, turnOf } from "../ai/agent";
import { MOCK_PICTURE } from "../ai/picture";
import { type Ctx, bearer, body, send, sendEvents } from "../http";
import { defineRoutes } from "../routes";

/**
 * Stand-in for an OpenAI-compatible API. Paths follow the official reference:
 * GET /v1/models, POST /v1/responses and POST /v1/images/generations (docs/ai-writing.md lists the pages).
 * The key decides the behaviour, so a test picks a case by the key it saves:
 *   sk-mock-...            accepted
 *   sk-mock-slow           accepted, answers after SLOW_MS; a stream stops for that long after its first word
 *   sk-mock-breaks         accepted, but a stream ends with an error after its first word
 *   sk-mock-ratelimit      accepted, but answers 429
 *   sk-mock-nocredit       accepted, but answers 429 credit_balance_exhausted
 *   sk-mock-noaccess       accepted, but answers 403
 *   sk-mock-blocked        accepted, but refuses every picture with 400 moderation_blocked
 *   anything else          401 invalid_api_key
 * A model id of `missing-model` answers 404 model_not_found.
 */
export const OPENAI_MODELS = ["mock-image-model", "mock-model", "mock-model-large"];
export const SLOW_MS = 4000;
export const OPENAI_ACCEPTED_PREFIX = "sk-mock-";

function apiError(
  ctx: Ctx,
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
) {
  return send(ctx, status, { error: { message, type: "invalid_request_error", param: null, code } }, headers);
}

function checkKey(ctx: Ctx): string | null {
  const key = bearer(ctx);
  if (!key || !key.startsWith(OPENAI_ACCEPTED_PREFIX)) {
    apiError(ctx, 401, "invalid_api_key", "Incorrect API key provided.");
    return null;
  }
  return key;
}

/** The failures a key asks for, the same for texts and pictures. True when it answered. */
function failsByKey(ctx: Ctx, key: string): boolean {
  if (key === "sk-mock-ratelimit")
    apiError(ctx, 429, "rate_limit_exceeded", "Rate limit reached.", { "retry-after": "20" });
  else if (key === "sk-mock-nocredit")
    apiError(ctx, 429, "credit_balance_exhausted", "You have no credits left.");
  else if (key === "sk-mock-noaccess")
    apiError(ctx, 403, "unsupported_country_region_territory", "Country not supported.");
  else return false;
  return true;
}

/** What the fake model says: a fixed prefix and the input, so a test can see exactly what was sent. */
export function mockCompletion(instructions: string, input: string): string {
  // A blog post is asked for in parts, so it is answered in parts.
  if (instructions.includes('"Title: "')) {
    const title = input.trim().split("\n")[0] ?? "";
    return `Title: ${title}\nDescription: Suggestion for: ${title}\n\nSuggestion: ${input.trim()}`;
  }
  const first = input.trim().split("\n")[0] ?? "";
  if (instructions.startsWith("Write an outline"))
    return `## Open with ${first}\nSay why it matters.\n\n## Show how\nGo step by step.\n\n## Close\nSay what to do next.`;
  if (instructions.startsWith("Suggest 6 ideas"))
    return ["Start with", "Mistakes in", "A checklist for"]
      .map((lead, i) => `${i + 1}. ${lead} ${first}: What to write about ${first}.`)
      .join("\n");
  const words = input.trim().split(/\s+/).filter(Boolean);
  if (/shorter|shorten/i.test(instructions))
    return words.slice(0, Math.max(1, Math.ceil(words.length / 2))).join(" ");
  return `Suggestion: ${input.trim()}`;
}

/** The answer in pieces of one word each. The keys above decide what happens after the first one. */
export async function* mockPieces(key: string, text: string): AsyncGenerator<string> {
  const pieces = text.match(/\s*\S+/g) ?? [];
  for (const [i, piece] of pieces.entries()) {
    if (i === 1 && key === "sk-mock-breaks") return;
    if (i === 1 && key === "sk-mock-slow") await new Promise((r) => setTimeout(r, SLOW_MS));
    yield piece;
  }
}

async function* responseEvents(
  key: string,
  text: string,
  calls: readonly MockCall[] = [],
): AsyncGenerator<unknown> {
  const at = { item_id: "msg_mock_1", output_index: 1, content_index: 0 };
  yield { type: "response.created", response: { id: "resp_mock_1", status: "in_progress" } };
  yield { type: "response.reasoning_summary_text.delta", item_id: "rs_mock_1", delta: "The mock thinks." };
  for await (const delta of mockPieces(key, text)) yield { type: "response.output_text.delta", ...at, delta };
  if (key === "sk-mock-breaks")
    yield { type: "error", code: "server_error", message: "The mock broke off.", param: null };
  else {
    const items = [
      { type: "reasoning", id: "rs_mock_1", summary: [], encrypted_content: "mock" },
      {
        type: "message",
        id: "msg_mock_1",
        role: "assistant",
        content: [{ type: "output_text", text, annotations: [] }],
      },
      ...calls.map(({ id, name, input }) => ({
        type: "function_call",
        id: `fc_${id}`,
        call_id: id,
        name,
        arguments: input,
      })),
    ];
    for (const [output_index, item] of items.entries())
      yield { type: "response.output_item.done", output_index, item };
    yield { type: "response.completed", response: { id: "resp_mock_1", status: "completed" } };
  }
}

type Said = { role?: string; content?: unknown };
/** What the person said last: the text itself, or the last message of a chat. */
export const lastSaid = (input: unknown): unknown =>
  Array.isArray(input) ? (input as Said[]).findLast((m) => m.role === "user")?.content : input;

export const openaiApi = defineRoutes("openai", [
  [
    "GET",
    /^\/v1\/models$/,
    (ctx) => {
      if (!checkKey(ctx)) return;
      send(ctx, 200, {
        object: "list",
        data: OPENAI_MODELS.map((id) => ({ id, object: "model", created: 1_700_000_000, owned_by: "mock" })),
      });
    },
  ],
  [
    "POST",
    /^\/v1\/responses$/,
    async (ctx) => {
      const key = checkKey(ctx);
      if (!key) return;
      if (failsByKey(ctx, key)) return;
      const b = body<{
        model?: unknown;
        input?: unknown;
        instructions?: unknown;
        stream?: unknown;
        tools?: unknown;
      }>(ctx);
      if (key === "sk-mock-slow" && !b.stream) await new Promise((r) => setTimeout(r, SLOW_MS));
      const agent = b.stream && Array.isArray(b.tools) && Array.isArray(b.input) ? turnOf(b.input) : null;
      const input = agent ? agent.said : lastSaid(b.input);
      if (typeof b.model !== "string" || typeof input !== "string")
        return apiError(ctx, 400, "invalid_request", "model and input are required.");
      if (b.model === "missing-model")
        return apiError(ctx, 404, "model_not_found", `The model ${b.model} does not exist.`);
      if (agent) {
        if (refusesPicture(b.model, b.input as unknown[]))
          return apiError(ctx, 400, "invalid_request", "This model does not take pictures.");
        const answer = mockAnswer(agent);
        return sendEvents(ctx, responseEvents(key, answer.text, answer.calls), { named: true });
      }
      const text = mockCompletion(typeof b.instructions === "string" ? b.instructions : "", input);
      if (b.stream) return sendEvents(ctx, responseEvents(key, text), { named: true });
      send(ctx, 200, {
        id: "resp_mock_1",
        object: "response",
        status: "completed",
        model: b.model,
        output: [
          { type: "reasoning", id: "rs_mock_1", summary: [] },
          {
            type: "message",
            id: "msg_mock_1",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text, annotations: [] }],
          },
        ],
      });
    },
  ],
  [
    "POST",
    /^\/v1\/images\/generations$/,
    async (ctx) => {
      const key = checkKey(ctx);
      if (!key || failsByKey(ctx, key)) return;
      if (key === "sk-mock-blocked")
        return apiError(ctx, 400, "moderation_blocked", "Your request was rejected by the safety system.");
      if (key === "sk-mock-slow") await new Promise((r) => setTimeout(r, SLOW_MS));
      const b = body<{ model?: unknown; prompt?: unknown; size?: unknown }>(ctx);
      if (typeof b.model !== "string" || typeof b.prompt !== "string")
        return apiError(ctx, 400, "invalid_request", "model and prompt are required.");
      if (b.model === "missing-model")
        return apiError(ctx, 404, "model_not_found", `The model ${b.model} does not exist.`);
      send(ctx, 200, { created: 1_700_000_000, size: b.size, data: [{ b64_json: MOCK_PICTURE }] });
    },
  ],
]);
