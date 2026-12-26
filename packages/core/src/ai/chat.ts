import { createCaller, modelIds, type AiCallOptions } from "./call";
import { AiError, type AiErrorKind, type AiProvider, type CompleteRequest } from "./provider";

type ChatAnswer = {
  error?: { code?: unknown };
  choices?: {
    finish_reason?: string | null;
    error?: { code?: unknown };
    message?: { content?: unknown };
    /** In a stream, the next piece in place of the message. */
    delta?: { content?: unknown };
  }[];
};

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
