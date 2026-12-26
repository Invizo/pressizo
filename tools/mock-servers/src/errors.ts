import { type Ctx, HttpError } from "./http";
import type { Fault } from "./state";

export interface ErrorReply {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

export interface ErrorOptions {
  message?: string;
  retryAfterSeconds?: number;
  duplicate?: boolean;
}

/** Status a network answers a duplicate post with. */
const DUPLICATE_STATUS: Record<string, number> = {
  github: 422,
  x: 403,
  linkedin: 422,
  bluesky: 400,
  meta: 400,
  threads: 400,
  youtube: 400,
};

const REASONS: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

function retryHeaders(status: number, seconds: number | undefined, extra: Record<string, string> = {}) {
  const headers = { ...extra };
  if (status === 429 || (status === 503 && seconds !== undefined)) {
    headers["retry-after"] = String(seconds ?? 30);
  }
  return headers;
}

/**
 * Each network's documented error body for a status. Bodies marked "best effort" in
 * docs/network-apis.md were not shown literally in the official pages.
 */
export function errorReply(service: string, status: number, opts: ErrorOptions = {}): ErrorReply {
  const reason = REASONS[status] ?? "Error";
  const retry = opts.retryAfterSeconds;
  const resetAt = Math.floor(Date.now() / 1000) + (retry ?? 30);
  switch (service) {
    case "github": {
      const message =
        opts.message ??
        (status === 401
          ? "Bad credentials"
          : status === 403
            ? "Resource not accessible by integration"
            : status === 429
              ? "You have exceeded a secondary rate limit. Please wait a few minutes before you try again."
              : status === 404
                ? "Not Found"
                : status === 422
                  ? "Validation Failed"
                  : reason);
      return {
        status,
        body: { message, documentation_url: "https://docs.github.com/rest", status: String(status) },
        headers: retryHeaders(status, retry),
      };
    }
    case "x": {
      const detail =
        opts.message ??
        (opts.duplicate
          ? "You are not allowed to create a Tweet with duplicate content."
          : status === 401
            ? "Unauthorized"
            : status === 429
              ? "Too Many Requests"
              : reason);
      const body: Record<string, unknown> = { title: reason, type: "about:blank", status, detail };
      if (status === 429) {
        Object.assign(body, {
          limit_scope: "user",
          limit_window: "15m",
          limit: 100,
          remaining: 0,
          reset: resetAt,
          retry_after: retry ?? 30,
        });
      }
      return {
        status,
        body,
        headers: retryHeaders(
          status,
          retry,
          status === 429
            ? {
                "x-rate-limit-limit": "100",
                "x-rate-limit-remaining": "0",
                "x-rate-limit-reset": String(resetAt),
              }
            : {},
        ),
      };
    }
    case "linkedin": {
      const message =
        opts.message ??
        (opts.duplicate
          ? "Content is a duplicate of urn:li:share:7000000000000000000"
          : status === 401
            ? "Invalid access token"
            : status === 429
              ? "Resource level throttle APPLICATION DAY limit for calls to this resource is reached."
              : reason);
      const code = opts.duplicate
        ? "DUPLICATE_POST"
        : status === 401
          ? "EXPIRED_ACCESS_TOKEN"
          : status === 429
            ? "TOO_MANY_REQUESTS"
            : status === 403
              ? "ACCESS_DENIED"
              : undefined;
      return {
        status,
        body: { status, ...(code ? { code } : {}), message },
        headers: retryHeaders(status, retry),
      };
    }
    case "bluesky": {
      const error =
        status === 401
          ? "AuthenticationRequired"
          : status === 429
            ? "RateLimitExceeded"
            : status === 403
              ? "Forbidden"
              : status >= 500
                ? "InternalServerError"
                : opts.duplicate
                  ? "DuplicateRecord"
                  : "InvalidRequest";
      const message =
        opts.message ??
        (status === 429
          ? "Rate Limit Exceeded"
          : status === 401
            ? "Authentication Required"
            : opts.duplicate
              ? "Duplicate record"
              : reason);
      return {
        status,
        body: { error, message },
        headers: retryHeaders(
          status,
          retry,
          status === 429
            ? {
                "ratelimit-limit": "5000",
                "ratelimit-remaining": "0",
                "ratelimit-reset": String(resetAt),
                "ratelimit-policy": "5000;w=3600",
              }
            : {},
        ),
      };
    }
    case "meta":
    case "threads": {
      const code = opts.duplicate
        ? 506
        : status === 401
          ? 190
          : status === 403
            ? 200
            : status === 429
              ? 4
              : status >= 500
                ? 2
                : 100;
      const message =
        opts.message ??
        (opts.duplicate
          ? "Duplicate status message"
          : status === 401
            ? "Error validating access token: Session has expired"
            : status === 403
              ? "(#200) Requires pages_manage_posts permission to manage the object"
              : status === 429
                ? "(#4) Application request limit reached"
                : status >= 500
                  ? "An unexpected error has occurred. Please retry your request later."
                  : "Invalid parameter");
      const error: Record<string, unknown> = {
        message,
        type: code === 2 ? "OAuthException" : "OAuthException",
        code,
        fbtrace_id: "A0mockTrace0000000",
      };
      if (status === 401) error.error_subcode = 463;
      if (code === 2) error.is_transient = true;
      return { status, body: { error }, headers: retryHeaders(status, retry) };
    }
    case "youtube": {
      const reasonCode = opts.duplicate
        ? "duplicate"
        : status === 401
          ? "authError"
          : status === 403
            ? "quotaExceeded"
            : status === 429
              ? "rateLimitExceeded"
              : status >= 500
                ? "backendError"
                : "badRequest";
      const message =
        opts.message ??
        (status === 401
          ? "Invalid Credentials"
          : status === 403
            ? "The request cannot be completed because you have exceeded your quota."
            : status === 429
              ? "Rate limit exceeded"
              : opts.duplicate
                ? "The video you are trying to upload is a duplicate of one already uploaded."
                : reason);
      const googleStatus =
        status === 401
          ? "UNAUTHENTICATED"
          : status === 403
            ? "PERMISSION_DENIED"
            : status === 429
              ? "RESOURCE_EXHAUSTED"
              : status >= 500
                ? "INTERNAL"
                : "INVALID_ARGUMENT";
      return {
        status,
        body: {
          error: {
            code: status,
            message,
            errors: [{ message, domain: "youtube.quota", reason: reasonCode }],
            status: googleStatus,
          },
        },
        headers: retryHeaders(status, retry),
      };
    }
    default:
      return {
        status,
        body: { error: reason, message: opts.message ?? reason },
        headers: retryHeaders(status, retry),
      };
  }
}

/** Throw from a handler to answer with the service's own error shape. */
export function fail(service: string, status: number, opts: ErrorOptions = {}): never {
  const r = errorReply(service, status, opts);
  throw new HttpError(r.status, r.body, r.headers);
}

export function faultResponse(ctx: Ctx, fault: Fault): ErrorReply {
  const status =
    fault.duplicate && fault.status === 0 ? (DUPLICATE_STATUS[fault.service] ?? 400) : fault.status;
  const base = errorReply(fault.service, status, {
    retryAfterSeconds: fault.retryAfterSeconds,
    duplicate: fault.duplicate,
  });
  return {
    status,
    body: fault.body ?? base.body,
    headers: {
      ...base.headers,
      ...(fault.retryAfterSeconds !== undefined ? { "retry-after": String(fault.retryAfterSeconds) } : {}),
      ...fault.headers,
    },
  };
}

export function duplicateStatus(service: string): number {
  return DUPLICATE_STATUS[service] ?? 400;
}
