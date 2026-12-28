import { createCaller, modelIds, type AiCallOptions } from "./call";
import { createImageMaker } from "./images";
import {
  AiError,
  type AgentAnswer,
  type AgentMessage,
  type AiProvider,
  type CompleteRequest,
} from "./provider";

type OutputPart = { type?: string; text?: unknown };
type OutputItem = {
  type?: string;
  content?: OutputPart[];
  call_id?: string;
  name?: string;
  arguments?: string;
};
type ResponseBody = {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: OutputItem[];
};

type StreamEvent = {
  type?: string;
  delta?: unknown;
  item_id?: string;
  content_index?: number;
  code?: unknown;
  item?: OutputItem;
  response?: ResponseBody & { error?: { code?: unknown } | null };
};

const CODES = {
  model_not_found: "model_unavailable",
  // Inside a stream there is no status, only the code.
  rate_limit_exceeded: "rate_limited",
  invalid_prompt: "rejected",
  // All of these come with status 429, like a rate limit.
  insufficient_quota: "no_credit",
  credit_balance_exhausted: "no_credit",
  organization_spend_limit_exceeded: "no_credit",
  project_spend_limit_exceeded: "no_credit",
  api_key_spend_limit_exceeded: "no_credit",
  organization_usage_limit_exceeded: "no_credit",
} as const;

/** A conversation as the items the API reads. An earlier answer goes back as it came, with its reasoning. */
const itemsOf = (messages: readonly AgentMessage[]): unknown[] =>
  messages.flatMap((message): unknown[] => {
    if (message.role === "user")
      return [
        {
          role: "user",
          content: message.pictures?.length
            ? [
                { type: "input_text", text: message.text },
                ...message.pictures.map(({ mime, data }) => ({
                  type: "input_image",
                  image_url: `data:${mime};base64,${data}`,
                })),
              ]
            : message.text,
        },
      ];
    if (message.role === "results")
      return message.results.map((r) => ({ type: "function_call_output", call_id: r.id, output: r.text }));
    if (Array.isArray(message.raw)) return message.raw;
    return [
      ...(message.text.trim() ? [{ role: "assistant", content: message.text }] : []),
      ...message.calls.map((c) => ({
        type: "function_call",
        call_id: c.id,
        name: c.name,
        arguments: c.input,
      })),
    ];
  });

/**
 * 16:9 in the size their reference gives as its example; both edges must be multiples of 16, which 1600 by 900 is not.
 * "medium" because "auto" may pick a quality that takes longer than the time limit.
 */
const COVER = { size: "1536x864", quality: "medium", output_format: "jpeg" };

/**
 * OpenAI. Paths and shapes follow the official reference (docs/ai-writing.md): GET /models, POST /responses with
 * `model`, `instructions` and `input`; the answer is the `output_text` parts of the `message` items.
 */
export function createOpenAiProvider(options: Omit<AiCallOptions, "codes">): AiProvider {
  const api = createCaller({ ...options, codes: CODES });
  const bodyFor = ({ model, instruction, messages }: CompleteRequest) => ({
    model,
    instructions: instruction,
    input:
      messages.length === 1 ? messages[0]!.text : messages.map(({ role, text }) => ({ role, content: text })),
    store: false,
  });
  const incomplete = (body: ResponseBody | undefined) =>
    api.fail(body?.incomplete_details?.reason === "content_filter" ? "rejected" : "cut_off");

  async function complete(request: CompleteRequest): Promise<string> {
    const json = (await api.post("/responses", request.credential, bodyFor(request))) as ResponseBody;
    if (json.status === "incomplete") throw incomplete(json);
    const text = textOf(json.output ?? []);
    if (!text) throw api.fail("empty");
    return text;
  }

  function textOf(output: readonly OutputItem[]): string {
    const parts: string[] = [];
    for (const item of output) {
      if (item.type !== "message") continue;
      for (const part of item.content ?? []) {
        if (part.type === "output_text" && typeof part.text === "string" && part.text.trim() !== "") {
          parts.push(part.text);
        }
      }
    }
    return parts.join("\n");
  }

  function answerOf(output: readonly OutputItem[]): AgentAnswer {
    const calls = output
      .filter((item) => item.type === "function_call")
      .map((c) => ({ id: String(c.call_id), name: String(c.name), input: c.arguments || "{}" }));
    const text = textOf(output);
    if (!text && calls.length === 0) throw api.fail("empty");
    return { text, calls, raw: output };
  }

  return {
    async check(credential) {
      await api.get("/models", credential);
    },

    listModels: async (credential) => modelIds(await api.get("/models", credential)),

    complete,

    async *stream(request) {
      const body = { ...bodyFor(request), stream: true };
      let part = "";
      let ended = false;
      try {
        for await (const json of api.stream("/responses", request.credential, body, request.signal)) {
          const event = json as StreamEvent;
          if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
            const from = `${event.item_id} ${event.content_index}`;
            // Parts are joined the way `complete` joins them.
            yield part && part !== from ? `\n${event.delta}` : event.delta;
            part = from;
          } else if (event.type === "response.completed") ended = true;
          else if (event.type === "response.incomplete") throw incomplete(event.response);
          else if (event.type === "response.failed") throw api.errorFor(500, event.response);
          else if (event.type === "error") throw api.errorFor(500, { error: { code: event.code } });
        }
      } catch (error) {
        // An account may be allowed to use a model but not to stream it. The answer then comes in one piece.
        if (part || !(error instanceof AiError) || error.field !== "stream") throw error;
        yield await complete(request);
        return;
      }
      if (!ended) throw api.fail("unreachable");
      if (!part) throw api.fail("empty");
    },

    async *converse(request) {
      const body = {
        model: request.model,
        instructions: request.instruction,
        input: itemsOf(request.messages),
        // Not strict: that wants every field of every tool, also the ones that may be left out.
        tools: request.tools.map(({ name, description, input }) => ({
          type: "function",
          name,
          description,
          parameters: input,
          strict: false,
        })),
        store: false,
        // Nothing is stored there, so the reasoning has to come along to go back with the results.
        include: ["reasoning.encrypted_content"],
      };
      const items: OutputItem[] = [];
      let part = "";
      let ended = false;
      try {
        const events = api.stream(
          "/responses",
          request.credential,
          { ...body, stream: true },
          request.signal,
        );
        for await (const json of events) {
          const event = json as StreamEvent;
          if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
            const from = `${event.item_id} ${event.content_index}`;
            yield { text: part && part !== from ? `\n${event.delta}` : event.delta };
            part = from;
          } else if (event.type === "response.output_item.done" && event.item) items.push(event.item);
          else if (event.type === "response.completed") ended = true;
          else if (event.type === "response.incomplete") throw incomplete(event.response);
          else if (event.type === "response.failed") throw api.errorFor(500, event.response);
          else if (event.type === "error") throw api.errorFor(500, { error: { code: event.code } });
        }
      } catch (error) {
        // As in `stream`: some accounts may use a model but not stream it.
        if (part || !(error instanceof AiError) || error.field !== "stream") throw error;
        const json = (await api.post("/responses", request.credential, body)) as ResponseBody;
        if (json.status === "incomplete") throw incomplete(json);
        const answer = answerOf(json.output ?? []);
        if (answer.text) yield { text: answer.text };
        yield { answer };
        return;
      }
      if (!ended) throw api.fail("unreachable");
      yield { answer: answerOf(items) };
    },

    images: createImageMaker({
      ...options,
      codes: CODES,
      path: "/images/generations",
      listPath: "/models",
      // Their list names no abilities, only ids, and every picture model has the word in its id.
      keep: (id) => id.includes("image"),
      extra: COVER,
    }),
  };
}
