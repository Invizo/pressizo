/**
 * Every failed network call ends as one of three classes, so the publisher can decide what to do
 * without knowing which network said what:
 *  - TemporaryError: try again, after `retryAfterSeconds` when the network said how long.
 *  - PermanentError: stop; the message says why in the network's words (no credential inside).
 *  - AuthRevokedError: the grant or token is gone; the member has to connect again.
 */
export type NetworkErrorClass = "temporary" | "permanent" | "authRevoked";

export abstract class NetworkError extends Error {
  abstract readonly kind: NetworkErrorClass;
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class TemporaryError extends NetworkError {
  readonly kind = "temporary" as const;
  constructor(
    message: string,
    status: number,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message, status);
  }
}

export class PermanentError extends NetworkError {
  readonly kind = "permanent" as const;
  constructor(
    message: string,
    status: number,
    /** "duplicate", "quota", "content" ... when the adapter can tell; used for messages and tests. */
    readonly reason: string | null = null,
  ) {
    super(message, status);
  }
}

export class AuthRevokedError extends NetworkError {
  readonly kind = "authRevoked" as const;
}

export const isNetworkError = (e: unknown): e is NetworkError => e instanceof NetworkError;

/** Retry-After as seconds. Accepts delta seconds or an HTTP date. */
export function parseRetryAfter(value: string | null | undefined, now: Date): number | null {
  if (!value) return null;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, Math.ceil(n));
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now.getTime()) / 1000));
}

export type ErrorFacts = {
  status: number;
  /** Network error code as a string ("190", "ExpiredToken", "quotaExceeded", "DUPLICATE_POST"). */
  code: string;
  message: string;
  retryAfterSeconds: number | null;
  /** Epoch seconds when the limit resets (X sends this). */
  resetAt: number | null;
};

const REVOKED_CODES = new Set([
  "190",
  "102",
  "ExpiredToken",
  "InvalidToken",
  "AuthenticationRequired",
  "invalid_grant",
  "invalid_token",
  "EXPIRED_ACCESS_TOKEN",
  "REVOKED_ACCESS_TOKEN",
  "authError",
]);
const RATE_CODES = new Set([
  "4",
  "17",
  "32",
  "341",
  "613",
  "2",
  "1",
  "RateLimitExceeded",
  "TOO_MANY_REQUESTS",
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "backendError",
]);
const DUPLICATE_CODES = new Set(["506", "DUPLICATE_POST", "DuplicateRecord", "duplicate"]);
const QUOTA_CODES = new Set(["quotaExceeded", "dailyLimitExceeded", "uploadLimitExceeded"]);

/** Turns what a network said into the class the publisher acts on. */
export function classify(facts: ErrorFacts, label: string, now: Date): NetworkError {
  const { status, code, message } = facts;
  const text = `${label} answered ${status || "no answer"}${message ? `: ${message}` : ""}`;
  if (QUOTA_CODES.has(code)) {
    return new PermanentError(`${text}. The daily quota is used up; try again tomorrow.`, status, "quota");
  }
  if (
    status === 401 ||
    REVOKED_CODES.has(code) ||
    (status === 400 && /expired|revoked|invalid.*token/i.test(message) && code !== "")
  ) {
    return new AuthRevokedError(text, status);
  }
  if (DUPLICATE_CODES.has(code) || /duplicate/i.test(message)) {
    return new PermanentError(text, status, "duplicate");
  }
  const retryAfter =
    facts.retryAfterSeconds ??
    (facts.resetAt ? Math.max(0, Math.ceil(facts.resetAt - now.getTime() / 1000)) : null);
  if (status === 0 || status === 408 || status === 429 || status >= 500 || RATE_CODES.has(code)) {
    return new TemporaryError(text, status, retryAfter);
  }
  return new PermanentError(text, status, status === 403 ? "forbidden" : "rejected");
}
