import { jsonResponse } from "../auth/http";
import { AI_PROVIDERS, type AiProviderId } from "./catalogue";
import type { UsableKey } from "./connection";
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

/** Why there is no key to work with, and who can change that. */
export function noKeyText(
  provider: AiProviderId,
  { code, team }: Pick<Extract<UsableKey, { ok: false }>, "code" | "team">,
  mayConnect: boolean,
): string {
  const { name } = AI_PROVIDERS[provider];
  if (code === "unreadable")
    return team
      ? `The key of the team for ${name} could not be read. Ask an Owner to connect it again on the Settings page.`
      : `Your stored key for ${name} could not be read. Connect it again on the Settings page.`;
  return mayConnect
    ? `Connect a key for ${name} on the Settings page first.`
    : `${name} is not connected for your team. Ask an Owner to connect it on the Settings page.`;
}

export const keyRefusal = (
  provider: AiProviderId,
  key: Extract<UsableKey, { ok: false }>,
  mayConnect: boolean,
): Response => refused(409, key.code, noKeyText(provider, key, mayConnect));

/** What a failed call comes to, in the error's own words unless the caller has better ones. */
export function failedCall(error: AiError, message = error.message): Response {
  const wait = error.retryAfterSeconds;
  return jsonResponse(
    STATUS[error.kind],
    { error: error.kind, message, ...(wait ? { retryAfterSeconds: wait } : {}) },
    wait ? { ...NO_STORE, "retry-after": String(wait) } : NO_STORE,
  );
}
