import { createCaller, modelIds, type AiCallOptions } from "./call";
import {
  AiError,
  type AgentMessage,
  type AiErrorKind,
  type AiProvider,
  type CompleteRequest,
} from "./provider";

type ToolCallPiece = { index?: number; id?: string; function?: { name?: string; arguments?: string } };
type ReasoningPiece = { type?: string; index?: number; text?: string; summary?: string };

type ChatAnswer = {
  error?: { code?: unknown };
  choices?: {
    finish_reason?: string | null;
    error?: { code?: unknown };
    message?: { content?: unknown };
    /** In a stream, the next piece in place of the message. */
    delta?: {
      content?: unknown;
      tool_calls?: ToolCallPiece[] | null;
      /** DeepSeek and Z.ai. */
      reasoning_content?: string | null;
      /** OpenRouter. */
      reasoning_details?: ReasoningPiece[] | null;
    };
  }[];
};

const messagesOf = (messages: readonly AgentMessage[]): unknown[] =>
  messages.flatMap((message): unknown[] => {
    if (message.role === "user")
      return [
        {
          role: "user",
          content: message.pictures?.length
            ? [
                { type: "text", text: message.text },
                ...message.pictures.map(({ mime, data }) => ({
                  type: "image_url",
                  image_url: { url: `data:${mime};base64,${data}` },
                })),
              ]
            : message.text,
        },
      ];
    if (message.role === "results")
      return message.results.map((r) => ({ role: "tool", tool_call_id: r.id, content: r.text }));
    return [message.raw ?? spoken(message.text, message.calls)];
  });

const spoken = (text: string, calls: readonly { id: string; name: string; input: string }[]) => ({
  role: "assistant",
  content: text,
  ...(calls.length > 0
    ? {
        tool_calls: calls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: c.input },
        })),
      }
    : {}),
});

/** Pieces of the same thought become one, in the order they came. They go back unchanged otherwise. */
function addReasoning(all: ReasoningPiece[], pieces: readonly ReasoningPiece[]): void {
  for (const piece of pieces) {
    const last = all.at(-1);
    const field =
      piece.type === "reasoning.text" ? "text" : piece.type === "reasoning.summary" ? "summary" : "";
    if (field && last && last.type === piece.type && last.index === piece.index) {
      const joined = (last[field] ?? "") + (piece[field] ?? "");
      const more = Object.entries(piece).filter(([, value]) => value !== null && value !== undefined);
      Object.assign(last, Object.fromEntries(more), { [field]: joined });
    } else all.push({ ...piece });
  }
}

export type ChatOptions = AiCallOptions & {
  /** A read that needs a key. Without one, the key is checked with a chat request that names no real model. */
  checkPath?: string;
  /** Where the provider lists its models, when it does. */
  listPath?: string;
  /** Further body fields for a model. */
  extra?: (model: string) => Record<string, unknown>;
};

/** Reasons to stop that mean there is no whole answer. Any other reason is a normal end. */
const UNFINISHED: Record<string, AiErrorKind> = {
  length: "cut_off",
  model_context_window_exceeded: "cut_off",
  content_filter: "rejected",
  sensitive: "rejected",
  network_error: "unreachable",
  insufficient_system_resource: "unreachable",
  aborted: "unreachable",
  error: "unreachable",
};

/**
 * Providers with an OpenAI-style chat API: POST /chat/completions with a system and a user message; the answer is the
 * first choice's `content`, never its `reasoning_content`.
 */
export function createChatProvider(options: ChatOptions): AiProvider {
  const api = createCaller(options);
  const { listPath } = options;
  const bodyFor = ({ model, instruction, messages }: CompleteRequest, stream: boolean) => ({
    model,
    messages: [
      { role: "system", content: instruction },
      ...messages.map(({ role, text }) => ({ role, content: text })),
    ],
    stream,
    ...options.extra?.(model),
  });
  /** The first choice, unless the answer reports a failure or stopped before its end. */
  function choiceOf(json: ChatAnswer) {
    const choice = json.choices?.[0];
    // OpenRouter reports a failure after the start inside an answer with status 200.
    const failed = json.error ?? choice?.error;
    if (failed) throw api.errorFor(Number(failed.code) || 502, { error: failed });
    const unfinished = UNFINISHED[choice?.finish_reason ?? ""];
    if (unfinished) throw api.fail(unfinished);
    return choice;
  }

  return {
    async check(credential) {
      if (options.checkPath) return void (await api.get(options.checkPath, credential));
      try {
        const messages = [{ role: "user", content: "key check" }];
        await api.post(
          "/chat/completions",
          credential,
          { model: "key-check", messages, max_tokens: 1, stream: false },
          "check",
        );
      } catch (error) {
        // The provider looks at the key first, so a complaint about the rest of the request means the key is good.
        if (error instanceof AiError && ["model_unavailable", "rejected"].includes(error.kind)) return;
        throw error;
      }
    },

    ...(listPath
      ? { listModels: async (credential: string) => modelIds(await api.get(listPath, credential)) }
      : {}),

    async complete(request) {
      const json = await api.post("/chat/completions", request.credential, bodyFor(request, false));
      const content = choiceOf(json as ChatAnswer)?.message?.content;
      if (typeof content !== "string" || content.trim() === "") throw api.fail("empty");
      return content;
    },

    async *converse(request) {
      const body = {
        model: request.model,
        messages: [{ role: "system", content: request.instruction }, ...messagesOf(request.messages)],
        tools: request.tools.map(({ name, description, input }) => ({
          type: "function",
          function: { name, description, parameters: input },
        })),
        stream: true,
        ...options.extra?.(request.model),
      };
      let text = "";
      let thought = "";
      let ended = false;
      const details: ReasoningPiece[] = [];
      const calls: { id: string; name: string; input: string }[] = [];
      for await (const json of api.stream("/chat/completions", request.credential, body, request.signal)) {
        const choice = choiceOf(json as ChatAnswer);
        const delta = choice?.delta;
        if (typeof delta?.content === "string" && delta.content !== "") {
          text += delta.content;
          yield { text: delta.content };
        }
        thought += delta?.reasoning_content ?? "";
        addReasoning(details, delta?.reasoning_details ?? []);
        for (const piece of delta?.tool_calls ?? []) {
          const at = piece.index ?? 0;
          const call = (calls[at] ??= { id: "", name: "", input: "" });
          if (piece.id) call.id = piece.id;
          if (piece.function?.name) call.name = piece.function.name;
          call.input += piece.function?.arguments ?? "";
        }
        ended ||= Boolean(choice?.finish_reason);
      }
      if (!ended) throw api.fail("unreachable");
      const made = calls.filter(Boolean).map((c) => ({ ...c, input: c.input || "{}" }));
      if (!text.trim() && made.length === 0) throw api.fail("empty");
      const raw = {
        ...spoken(text, made),
        ...(thought ? { reasoning_content: thought } : {}),
        ...(details.length > 0 ? { reasoning_details: details } : {}),
      };
      yield { answer: { text, calls: made, raw } };
    },

    async *stream(request) {
      let some = false;
      let ended = false;
      const body = bodyFor(request, true);
      for await (const json of api.stream("/chat/completions", request.credential, body, request.signal)) {
        const choice = choiceOf(json as ChatAnswer);
        const content = choice?.delta?.content;
        if (typeof content === "string" && content !== "") {
          some ||= content.trim() !== "";
          yield content;
        }
        ended ||= Boolean(choice?.finish_reason);
      }
      if (!ended) throw api.fail("unreachable");
      if (!some) throw api.fail("empty");
    },
  };
}
