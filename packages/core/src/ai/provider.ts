import type { AiMessage } from "./instructions";

/**
 * The seam between the Studio and the AI services (design decision 10). Each one is reached over its public API with
 * the person's own key (providers.ts). A second credential type (for example OAuth) would add another
 * implementation without touching callers.
 */

export type AiErrorKind =
  | "invalid_key"
  | "no_credit"
  | "not_allowed"
  | "rate_limited"
  | "timeout"
  | "unreachable"
  | "model_unavailable"
  | "rejected"
  | "cut_off"
  | "empty";

/** What a person reads when a call fails, given the provider's name. Never contains the key, the text or provider wording. */
export const AI_ERROR_MESSAGES: Record<AiErrorKind, (provider: string) => string> = {
  invalid_key: (p) =>
    `${p} did not accept your key. Check on the Settings page that it is complete and still active.`,
  no_credit: (p) =>
    `Your ${p} account has no credit left or has reached its spending limit. Add credit or raise the limit there, then try again.`,
  not_allowed: (p) =>
    `${p} does not allow this for your key. Check what the key may do and what your plan there includes.`,
  rate_limited: (p) => `${p} says too many requests were made. Wait a moment and try again.`,
  timeout: (p) => `${p} did not answer in time. Your text is unchanged. Try again.`,
  unreachable: (p) =>
    `${p} could not be reached or is not working at the moment. Your text is unchanged. Try again.`,
  model_unavailable: (p) =>
    `The model chosen for ${p} does not exist there or is not available for your key. Choose another model.`,
  rejected: (p) => `${p} refused this request. Shorten the text or change the instruction, then try again.`,
  cut_off: (p) =>
    `${p} stopped before the suggestion was complete. Your text is unchanged. Send a shorter text and try again.`,
  empty: (p) => `${p} sent back no text. Your text is unchanged. Try again.`,
};

/** The same for somebody who writes with the team's key, where the words above would send them to a key they do not have. */
const AI_TEAM_MESSAGES: Partial<Record<AiErrorKind, (provider: string) => string>> = {
  invalid_key: (p) =>
    `${p} did not accept the key of the team. Ask an Owner to check it on the Settings page.`,
  no_credit: (p) =>
    `The team's ${p} account has no credit left or has reached its spending limit. Tell an Owner.`,
  not_allowed: (p) => `${p} does not allow this for the key of the team. Tell an Owner.`,
  model_unavailable: (p) =>
    `The model chosen for ${p} does not exist there or is not available for the key of the team. Ask an Owner to choose another one.`,
};

/** What a person reads when a call with this key failed. `own` are the caller's words where the general ones do not fit. */
export const failureText = (kind: AiErrorKind, provider: string, team: boolean, own?: string): string =>
  (team ? AI_TEAM_MESSAGES[kind]?.(provider) : undefined) ?? own ?? AI_ERROR_MESSAGES[kind](provider);

/** What a person reads when their key could not be saved, where the words above would not fit. */
export const AI_KEY_MESSAGES: Partial<Record<AiErrorKind, (provider: string) => string>> = {
  invalid_key: (p) => `The key was not accepted. Check that it is complete, still active and made for ${p}.`,
  timeout: (p) => `${p} did not answer in time, so the key is not saved. Try again.`,
  unreachable: (p) =>
    `${p} could not be reached or is not working at the moment, so the key is not saved. Try again.`,
  rejected: (p) => `${p} could not check this key, so it is not saved. Create a new key there and try again.`,
};

/** The same for a cover picture, where the words above speak of a text. */
export const AI_IMAGE_MESSAGES: Partial<Record<AiErrorKind, (provider: string) => string>> = {
  timeout: (p) =>
    `${p} did not send a picture in time. It may still charge for it. Try again, or ask an Owner to pick a faster picture model.`,
  unreachable: (p) => `${p} could not be reached or is not working at the moment. Try again.`,
  model_unavailable: (p) =>
    `The picture model chosen for ${p} does not exist there or is not available for this key. Ask an Owner to pick another one.`,
  rejected: (p) =>
    `${p} refused to make this picture. Describe it in other words. If that does not help, ask an Owner to pick another picture model.`,
  empty: (p) => `${p} sent back no picture the Studio can use. Try again.`,
};

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    /** The provider's name, for the message. */
    provider: string,
    readonly retryAfterSeconds?: number,
    /** The request field the provider complained about, when it names one. */
    readonly field?: string,
  ) {
    super(AI_ERROR_MESSAGES[kind](provider));
    this.name = "AiError";
  }
}

export type CompleteRequest = {
  credential: string;
  model: string;
  /** The fixed system instruction, with the person's own instruction appended. */
  instruction: string;
  /** The text the person chose to send, then any follow-ups with the answers they are about. */
  messages: AiMessage[];
};

export type StreamRequest = CompleteRequest & {
  /** Aborted when the person stops the answer or leaves the page. */
  signal?: AbortSignal | undefined;
};

/** Something the model may ask the Studio to do. `input` is a JSON Schema. */
export type AgentTool = { name: string; description: string; input: Record<string, unknown> };
/** `input` is the JSON as the model wrote it. It may be broken. */
export type AgentCall = { id: string; name: string; input: string };
export type AgentResult = { id: string; name: string; text: string; failed: boolean };
/** A picture as base64. */
export type AgentPicture = { mime: "image/jpeg"; data: string };
export type AgentMessage =
  | { role: "user"; text: string; pictures?: AgentPicture[] }
  /**
   * `raw` is the answer as the provider sent it, with the thinking it wants back unchanged. It is good only for the
   * same provider and model; without it the answer is built from the text and the calls.
   */
  | { role: "assistant"; text: string; calls: AgentCall[]; raw?: unknown }
  /** One result for each call of the answer before it. */
  | { role: "results"; results: AgentResult[] };

export type AgentRequest = {
  credential: string;
  model: string;
  instruction: string;
  messages: AgentMessage[];
  tools: AgentTool[];
  signal?: AbortSignal | undefined;
};
export type AgentAnswer = { text: string; calls: AgentCall[]; raw: unknown };
/** The text in pieces, then once the whole answer. */
export type AgentPiece = { text: string } | { answer: AgentAnswer };

export type MakeImageRequest = {
  credential: string;
  model: string;
  prompt: string;
};

export interface ImageMaker {
  /** Ids of the models that make pictures. */
  listModels(credential: string): Promise<string[]>;
  /** One picture as a JPEG, PNG or WebP file, in the shape and size the provider chose. */
  make(request: MakeImageRequest): Promise<Buffer>;
}

export interface AiProvider {
  /** Resolves when the credential works; throws AiError otherwise. */
  check(credential: string): Promise<void>;
  /** Model ids the credential can use. Absent when the provider documents no way to list them. */
  listModels?(credential: string): Promise<string[]>;
  /** One suggestion as plain text. */
  complete(request: CompleteRequest): Promise<string>;
  /** The same suggestion in pieces, as the provider writes it. Throws AiError when it ends before it is whole. */
  stream(request: StreamRequest): AsyncIterable<string>;
  /** One answer in a conversation with tools. Throws AiError when it ends before it is whole. */
  converse(request: AgentRequest): AsyncIterable<AgentPiece>;
  /** Present for the providers in `IMAGE_PROVIDER_IDS`. */
  images?: ImageMaker;
}
