import { createCaller, modelIds, type AiCallOptions } from "./call";
import {
  AiError,
  type AgentAnswer,
  type AgentMessage,
  type AgentPiece,
  type AgentRequest,
  type AiProvider,
  type CompleteRequest,
} from "./provider";

type MessageBody = { stop_reason?: string | null; content?: { type?: string; text?: unknown }[] };

type StreamEvent = {
  type?: string;
  index?: number;
  delta?: { type?: string; text?: unknown; stop_reason?: string | null };
  error?: { type?: string };
};

/** A part of an answer. It goes back as it came, so fields this code does not know are kept. */
type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown };
type BlockEvent = {
  type?: string;
  index?: number;
  content_block?: Block;
  delta?: {
    type?: string;
    text?: string;
    thinking?: string;
    signature?: string;
    partial_json?: string;
    stop_reason?: string | null;
  };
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
/** An answer of the assistant can hold a whole blog post, after its thinking. */
const MAX_AGENT_TOKENS = 32_000;

const isThinking = (block: Block) => block.type === "thinking" || block.type === "redacted_thinking";

const blocksOf = (message: Extract<AgentMessage, { role: "assistant" }>): Block[] =>
  Array.isArray(message.raw)
    ? (message.raw as Block[])
    : [
        ...(message.text.trim() ? [{ type: "text", text: message.text }] : []),
        ...message.calls.map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: objectOf(call.input),
        })),
      ];

/** The API takes back only an object, so a broken input goes back empty. Its result says what was wrong. */
function objectOf(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const messagesOf = (messages: readonly AgentMessage[], thinking: boolean) =>
  messages.map((message) => {
    if (message.role === "user")
      return {
        role: "user",
        content: message.pictures?.length
          ? [
              ...message.pictures.map(({ mime, data }) => ({
                type: "image",
                source: { type: "base64", media_type: mime, data },
              })),
              { type: "text", text: message.text },
            ]
          : message.text,
      };
    if (message.role === "results")
      return {
        role: "user",
        content: message.results.map((r) => ({
          type: "tool_result",
          tool_use_id: r.id,
          content: r.text,
          ...(r.failed ? { is_error: true } : {}),
        })),
      };
    return { role: "assistant", content: blocksOf(message).filter((b) => thinking || !isThinking(b)) };
  });

export type ClaudeOptions = Omit<AiCallOptions, "codes"> & {
  /** Anthropic's own address, which takes fields that a service with the same format may refuse. */
  own?: boolean;
};

/**
 * The Claude API. Paths and shapes follow the official reference (docs/ai-writing.md): GET /models, POST /messages with
 * `model`, `max_tokens`, `system` and one user message; the answer is the `text` blocks.
 */
export function createClaudeProvider({ own = false, ...options }: ClaudeOptions): AiProvider {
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
  async function* converse(request: AgentRequest, thinking: boolean): AsyncGenerator<AgentPiece> {
    // The tools and the instruction are the same in every step, so they are read from the provider's cache.
    const cached = own ? { cache_control: { type: "ephemeral" } } : {};
    const body = {
      model: request.model,
      max_tokens: MAX_AGENT_TOKENS,
      system: [{ type: "text", text: request.instruction, ...cached }],
      tools: request.tools.map(({ name, description, input }) => ({
        name,
        description,
        input_schema: input,
        // Without it a long text in a call comes in one piece at the end, after a silence that looks like a failure.
        ...(own ? { eager_input_streaming: true } : {}),
      })),
      messages: messagesOf(request.messages, thinking),
      stream: true,
      ...cached,
    };
    const blocks: Block[] = [];
    const inputs: string[] = [];
    let ended = false;
    for await (const json of api.stream("/messages", request.credential, body, request.signal)) {
      const event = json as BlockEvent;
      const at = event.index ?? 0;
      if (event.type === "error") throw api.errorFor(STATUS_OF[event.error?.type ?? ""] ?? 500, event);
      if (event.type === "message_stop") ended = true;
      if (event.type === "message_delta") checkStop(event.delta?.stop_reason);
      if (event.type === "content_block_start" && event.content_block) {
        const before = blocks.some((b) => b.type === "text" && b.text);
        blocks[at] = { ...event.content_block };
        // Blocks are joined the way `complete` joins them.
        if (event.content_block.type === "text" && before) yield { text: "\n" };
      }
      const block = blocks[at];
      if (event.type !== "content_block_delta" || !block) continue;
      const { delta } = event;
      if (delta?.type === "text_delta" && delta.text) {
        block.text = (block.text ?? "") + delta.text;
        yield { text: delta.text };
      } else if (delta?.type === "thinking_delta") {
        block.thinking = (block.thinking ?? "") + (delta.thinking ?? "");
      } else if (delta?.type === "signature_delta") Object.assign(block, { signature: delta.signature });
      else if (delta?.type === "input_json_delta")
        inputs[at] = (inputs[at] ?? "") + (delta.partial_json ?? "");
    }
    if (!ended) throw api.fail("unreachable");
    const answer: AgentAnswer = { text: "", calls: [], raw: [] };
    const kept: Block[] = [];
    for (const [i, block] of blocks.entries()) {
      // The API refuses an empty text when it comes back.
      if (!block || (block.type === "text" && !block.text)) continue;
      if (block.type === "text") answer.text += `${answer.text ? "\n" : ""}${block.text}`;
      if (block.type === "tool_use") {
        const input = inputs[i] || JSON.stringify(block.input ?? {});
        answer.calls.push({ id: String(block.id), name: String(block.name), input });
        block.input = objectOf(input);
      }
      kept.push(block);
    }
    if (kept.every(isThinking)) throw api.fail("empty");
    yield { answer: { ...answer, raw: kept } };
  }

  return {
    async *converse(request) {
      let some = false;
      try {
        for await (const piece of converse(request, true)) {
          some = true;
          yield piece;
        }
      } catch (error) {
        // Thinking is refused once anything before it has changed, such as the tools after a change of the role. The
        // rest of the conversation is still good without it.
        const had = request.messages.some((m) => m.role === "assistant" && blocksOf(m).some(isThinking));
        if (some || !had || !(error instanceof AiError) || error.kind !== "rejected") throw error;
        yield* converse(request, false);
      }
    },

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
