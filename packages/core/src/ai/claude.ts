import { createCaller, modelIds, type AiCallOptions } from "./call";
import type { AiProvider, CompleteRequest } from "./provider";

type MessageBody = { stop_reason?: string | null; content?: { type?: string; text?: unknown }[] };

type StreamEvent = {
  type?: string;
  index?: number;
  delta?: { type?: string; text?: unknown; stop_reason?: string | null };
  error?: { type?: string };
};

/** The status each error type has outside a stream (https://platform.claude.com/docs/en/api/errors). */
const STATUS_OF: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  billing_error: 402,
  permission_error: 403,
  not_found_error: 404,
  rate_limit_error: 429,
  timeout_error: 504,
  overloaded_error: 529,
};

const CODES = {
  // Both come with status 429, like a rate limit.
  enforced_spend_limit_reached: "no_credit",
  contract_spend_limit_reached: "no_credit",
} as const;

/** The API wants a limit. Thinking counts towards it, and every current Claude model allows more than this. */
const MAX_TOKENS = 16_000;

/**
 * The Claude API. Paths and shapes follow the official reference (docs/ai-writing.md): GET /models, POST /messages with
 * `model`, `max_tokens`, `system` and one user message; the answer is the `text` blocks.
 */
export function createClaudeProvider(options: Omit<AiCallOptions, "codes">): AiProvider {
  const api = createCaller({ ...options, codes: CODES });
  const bodyFor = ({ model, instruction, messages }: CompleteRequest) => ({
    model,
    max_tokens: MAX_TOKENS,
    system: instruction,
    messages: messages.map(({ role, text }) => ({ role, content: text })),
  });
  /** A reason to stop that means there is no whole answer. */
  function checkStop(reason: string | null | undefined) {
    if (reason === "refusal") throw api.fail("rejected");
    if (reason === "max_tokens" || reason === "model_context_window_exceeded") throw api.fail("cut_off");
  }
  return {
    async check(credential) {
      await api.get("/models?limit=1", credential);
    },

    listModels: async (credential) => modelIds(await api.get("/models?limit=1000", credential)),

    async complete(request) {
      const json = (await api.post("/messages", request.credential, bodyFor(request))) as MessageBody;
      checkStop(json.stop_reason);
      const parts = (json.content ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .filter((t): t is string => typeof t === "string" && t.trim() !== "");
      if (parts.length === 0) throw api.fail("empty");
      return parts.join("\n");
    },

    async *stream(request) {
      const body = { ...bodyFor(request), stream: true };
      let block: number | undefined;
      let ended = false;
      for await (const json of api.stream("/messages", request.credential, body, request.signal)) {
        const event = json as StreamEvent;
        if (event.type === "error") throw api.errorFor(STATUS_OF[event.error?.type ?? ""] ?? 500, event);
        if (event.type === "message_stop") ended = true;
        if (event.type === "message_delta") checkStop(event.delta?.stop_reason);
        if (event.type !== "content_block_delta" || event.delta?.type !== "text_delta") continue;
        const { text } = event.delta;
        if (typeof text !== "string" || text === "") continue;
        // Blocks are joined the way `complete` joins them.
        yield block !== undefined && block !== event.index ? `\n${text}` : text;
        block = event.index ?? 0;
      }
      if (!ended) throw api.fail("unreachable");
      if (block === undefined) throw api.fail("empty");
    },
  };
}
