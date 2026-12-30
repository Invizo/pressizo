/**
 * The AI providers a person can choose. No imports from the server side: the browser uses this file too.
 * The addresses are not here, they come from the server's configuration and never from a person (providers.ts).
 */

/** In the order the Settings page lists them. */
export const AI_PROVIDER_IDS = [
  "anthropic",
  "openai",
  "deepseek",
  "glm",
  "commandcode",
  "openrouter",
] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export type AiProviderInfo = {
  /** Names the product and, where that is another word, the company that receives the text. */
  name: string;
  keyLabel: string;
  /** Where the person creates a key. */
  keyPage: string;
  /** What to watch for when creating one, or nothing. */
  keyNote: string;
};

export const AI_PROVIDERS: Record<AiProviderId, AiProviderInfo> = {
  anthropic: {
    name: "Claude (Anthropic)",
    keyLabel: "Anthropic API key",
    keyPage: "https://platform.claude.com/keys/api-keys",
    keyNote: "Create it for one workspace. A Claude subscription does not pay for API use.",
  },
  openai: {
    name: "ChatGPT (OpenAI)",
    keyLabel: "OpenAI API key",
    keyPage: "https://platform.openai.com/api-keys",
    keyNote: "A ChatGPT subscription does not pay for API use.",
  },
  deepseek: {
    name: "DeepSeek",
    keyLabel: "DeepSeek API key",
    keyPage: "https://platform.deepseek.com/api_keys",
    keyNote: "",
  },
  glm: {
    name: "GLM (Z.ai)",
    keyLabel: "Z.ai API key",
    keyPage: "https://z.ai/manage-apikey/apikey-list",
    keyNote: "Create a Standard API Key, not one for a Coding Plan.",
  },
  commandcode: {
    name: "Command Code",
    keyLabel: "Command Code API key",
    keyPage: "https://commandcode.ai/settings/keys",
    keyNote: "The Go plan has no API access.",
  },
  openrouter: {
    name: "OpenRouter",
    keyLabel: "OpenRouter API key",
    keyPage: "https://openrouter.ai/settings/keys",
    keyNote: "",
  },
};

/**
 * The providers that can make a picture and send it back in the answer. Claude, DeepSeek and Command Code make none, and
 * Z.ai answers with a link the server would have to follow.
 */
export const IMAGE_PROVIDER_IDS = ["openai", "openrouter"] as const satisfies readonly AiProviderId[];
export type ImageProviderId = (typeof IMAGE_PROVIDER_IDS)[number];

export const isImageProviderId = (value: unknown): value is ImageProviderId =>
  (IMAGE_PROVIDER_IDS as readonly unknown[]).includes(value);

export const isAiProviderId = (value: unknown): value is AiProviderId =>
  (AI_PROVIDER_IDS as readonly unknown[]).includes(value);

/**
 * The provider a request names. A page opened before there was a choice names none, and it said OpenAI.
 * Null for anything that is not a provider.
 */
export const requestedProvider = (value: unknown): AiProviderId | null =>
  value === undefined ? "openai" : isAiProviderId(value) ? value : null;

/** Some OpenRouter ids start with a tilde. */
const MODEL_ID = /^~?[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

export const isModelId = (value: unknown): value is string =>
  typeof value === "string" && MODEL_ID.test(value);

/** What the signed-in member uses for suggestions, as the editors show it. */
export type AiUse = {
  /** Null while there is no key they can use, their own or the team's. */
  provider: AiProviderId | null;
  /** Null until one is chosen for this provider. */
  model: string | null;
  /** Every provider they can use. */
  connected: AiProviderId[];
  /** They write with a key somebody shared with the team, so the model is not theirs to choose. */
  team: boolean;
  /** Their role may connect a provider. */
  mayConnect: boolean;
};

/** The answer to "which models can my key use?" for one provider. */
export type AiModelList = {
  /** Null when there is no list; `note` says why. */
  models: string[] | null;
  /** Whether a model id may also be typed. */
  typed: boolean;
  note: string | null;
};
