import type { AiCallOptions } from "./call";
import { AI_PROVIDERS, type AiProviderId } from "./catalogue";
import { createChatProvider } from "./chat";
import { createClaudeProvider } from "./claude";
import { createImageMaker } from "./images";
import { createOpenAiProvider } from "./openai";
import { AiError, type AiProvider, type CompleteRequest } from "./provider";

export type AiProviderUrls = Record<AiProviderId, string>;
export type AiProviders = Record<AiProviderId, AiProvider>;

/** Error codes of Z.ai (https://docs.z.ai/api-reference/api-code). Most limits come with status 429. */
const GLM_CODES = {
  1113: "no_credit",
  1308: "no_credit",
  1309: "no_credit",
  1310: "no_credit",
  1314: "no_credit",
  1316: "no_credit",
  1317: "no_credit",
  1318: "no_credit",
  1319: "no_credit",
  1320: "no_credit",
  1321: "no_credit",
  1211: "model_unavailable",
  1311: "model_unavailable",
  // A key made for another product of theirs.
  1315: "invalid_key",
} as const;

/** https://commandcode.ai/docs/provider-api, "Errors". */
const COMMANDCODE_CODES = {
  unsupported_model: "model_unavailable",
  model_region_unavailable: "model_unavailable",
  content_policy_refused: "rejected",
  upstream_refused: "rejected",
} as const;

/** https://openrouter.ai/docs/api/reference/errors-and-debugging, `metadata.error_type`. */
const OPENROUTER_CODES = {
  content_policy_violation: "rejected",
  refusal: "rejected",
} as const;

/** Writing help needs little thinking, and both providers think at length unless told otherwise. */
const LOW_EFFORT = { reasoning_effort: "low" };

/** `reasoning_effort` exists from GLM-5.2 on (https://docs.z.ai/guides/capabilities/thinking). */
function takesEffort(model: string): boolean {
  const [, major, minor] = /^glm-(\d+)(?:\.(\d+))?/i.exec(model) ?? [];
  return Number(major) > 5 || (Number(major) === 5 && Number(minor) >= 2);
}

/** Some providers answer an unknown model like any other bad request. Their list tells the two apart. */
function tellingUnknownModels(name: string, provider: AiProvider): AiProvider {
  async function told(
    error: unknown,
    request: Pick<CompleteRequest, "credential" | "model">,
  ): Promise<unknown> {
    if (!(error instanceof AiError) || error.kind !== "rejected") return error;
    const ids = (await provider.listModels?.(request.credential).catch(() => null)) ?? [];
    // OpenRouter takes an id with an ending such as ":nitro" that its list does not have.
    const known = [request.model, request.model.replace(/:[^:/]*$/, "")].some((id) => ids.includes(id));
    return known || ids.length === 0 ? error : new AiError("model_unavailable", name);
  }
  return {
    ...provider,
    async complete(request) {
      try {
        return await provider.complete(request);
      } catch (error) {
        throw await told(error, request);
      }
    },
    async *converse(request) {
      try {
        yield* provider.converse(request);
      } catch (error) {
        throw await told(error, request);
      }
    },
    async *stream(request) {
      try {
        yield* provider.stream(request);
      } catch (error) {
        throw await told(error, request);
      }
    },
  };
}

/** Every provider, each at its own fixed address from the server's configuration. */
export function createAiProviders(
  urls: AiProviderUrls,
  options: Pick<AiCallOptions, "fetch" | "timeoutMs"> = {},
): AiProviders {
  const at = (id: AiProviderId) => ({ ...options, name: AI_PROVIDERS[id].name, baseUrl: urls[id] });
  const telling = (id: AiProviderId, provider: AiProvider) =>
    tellingUnknownModels(AI_PROVIDERS[id].name, provider);

  // Command Code wants one id per conversation. A suggestion is a conversation of its own.
  const commandCode = {
    ...at("commandcode"),
    headers: () => ({ "commandcode-session-id": crypto.randomUUID() }),
  };
  const commandCodeChat = createChatProvider({
    ...commandCode,
    codes: COMMANDCODE_CODES,
    // The list is public there, so it cannot check a key.
    listPath: "/models",
  });
  const commandCodeClaude = createClaudeProvider(commandCode);
  /** It answers its Claude models only at the address with Anthropic's format. */
  const commandCodeFor = (model: string) =>
    model.startsWith("claude-") ? commandCodeClaude : commandCodeChat;

  return {
    anthropic: createClaudeProvider({
      ...at("anthropic"),
      own: true,
      headers: () => ({ "anthropic-version": "2026-10-21" }),
    }),
    openai: createOpenAiProvider(at("openai")),
    deepseek: telling(
      "deepseek",
      createChatProvider({
        ...at("deepseek"),
        checkPath: "/models",
        listPath: "/models",
        extra: () => LOW_EFFORT,
      }),
    ),
    glm: createChatProvider({
      ...at("glm"),
      codes: GLM_CODES,
      extra: (model) => (takesEffort(model) ? LOW_EFFORT : {}),
    }),
    commandcode: telling("commandcode", {
      ...commandCodeChat,
      complete: (request) => commandCodeFor(request.model).complete(request),
      stream: (request) => commandCodeFor(request.model).stream(request),
      converse: (request) => commandCodeFor(request.model).converse(request),
    }),
    openrouter: {
      ...telling(
        "openrouter",
        createChatProvider({
          ...at("openrouter"),
          codes: OPENROUTER_CODES,
          // GET /models is public there; these two need the key.
          checkPath: "/key",
          listPath: "/models/user",
        }),
      ),
      images: createImageMaker({
        ...at("openrouter"),
        codes: OPENROUTER_CODES,
        path: "/images",
        listPath: "/images/models",
        // Their models differ in what else they take, and some refuse a field they do not know.
        extra: { aspect_ratio: "16:9" },
      }),
    },
  };
}
