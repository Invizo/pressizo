import { jsonResponse } from "../auth/http";
import { AI_PROVIDERS, type AiProviderId } from "./catalogue";
import type { KeyRead } from "./connection";
import type { AiError, AiErrorKind } from "./provider";

/** The answers of the routes that call a provider for a person (suggest.ts, cover.ts). Never cached. */
export const NO_STORE = { "cache-control": "no-store" };

const STATUS: Record<AiErrorKind, number> = {
  invalid_key: 409,
  no_credit: 409,
  not_allowed: 409,
  rate_limited: 429,
  timeout: 504,
  unreachable: 502,
  model_unavailable: 409,
  rejected: 422,
  cut_off: 502,
  empty: 502,
};

export const refused = (status: number, error: string, message: string): Response =>
  jsonResponse(status, { error, message }, NO_STORE);

/** The person has no key for this provider, or it cannot be opened any more. */
export function keyRefusal(provider: AiProviderId, code: Extract<KeyRead, { ok: false }>["code"]): Response {
  const { name } = AI_PROVIDERS[provider];
  return refused(
    409,
    code,
    code === "not_connected"
      ? `Connect your own key for ${name} on the Settings page first.`
      : `Your stored key for ${name} could not be read. Connect it again on the Settings page.`,
  );
}

/** What a failed call comes to, in the error's own words unless the caller has better ones. */
export function failedCall(error: AiError, message = error.message): Response {
  const wait = error.retryAfterSeconds;
  return jsonResponse(
    STATUS[error.kind],
    { error: error.kind, message, ...(wait ? { retryAfterSeconds: wait } : {}) },
    wait ? { ...NO_STORE, "retry-after": String(wait) } : NO_STORE,
  );
}
