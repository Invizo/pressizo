import { redactSecrets } from "../accounts/redact";
import type { Credentials } from "../accounts/types";
import { classify, parseRetryAfter, type ErrorFacts } from "./errors";
import type { AdapterDeps } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = any;

export type CallOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  bytes?: Uint8Array;
  multipart?: FormData;
  /** Statuses besides 2xx that are an answer, not an error (YouTube resumable upload answers 308). */
  accept?: number[];
};

export type Answer = { status: number; headers: Headers; body: Body };

const text = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** The few fields of an error body that matter; everything else is dropped. */
export function errorFacts(status: number, headers: Headers, body: Body, now: Date): ErrorFacts {
  const err = body && typeof body === "object" ? body : {};
  const nested = err.error && typeof err.error === "object" ? err.error : null;
  let code: string;
  let message: string;
  if (nested) {
    // Graph: {error:{code, message}}; Google: {error:{code, message, errors:[{reason}]}}
    const reason = Array.isArray(nested.errors) ? text(nested.errors[0]?.reason) : "";
    code = reason || text(nested.code);
    message = text(nested.message);
    if (nested.is_transient === true && !code) code = "2";
  } else if (typeof err.error === "string") {
    code = err.error; // Bluesky and OAuth: {error, message|error_description}
    message = text(err.message ?? err.error_description);
  } else {
    code = text(err.code); // LinkedIn: {status, code, message}
    message = text(err.detail ?? err.message ?? err.title);
  }
  const retryBody = Number(err.retry_after);
  const retryHeader = parseRetryAfter(headers.get("retry-after"), now);
  const reset = Number(headers.get("x-rate-limit-reset") ?? err.reset ?? headers.get("ratelimit-reset"));
  return {
    status,
    code,
    message: message.slice(0, 200),
    retryAfterSeconds: retryHeader ?? (Number.isFinite(retryBody) && retryBody > 0 ? retryBody : null),
    resetAt: Number.isFinite(reset) && reset > 1e9 ? reset : null,
  };
}

/** One HTTP client per adapter: classifies every failure and keeps credentials out of messages. */
export function createHttp(deps: AdapterDeps, label: string) {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? (() => new Date());
  const known: (string | undefined)[] = [deps.settings.clientSecret];

  async function call(url: string, options: CallOptions = {}, creds?: Credentials): Promise<Answer> {
    const headers: Record<string, string> = { accept: "application/json", ...options.headers };
    let body: NonNullable<RequestInit["body"]> | undefined;
    if (options.json !== undefined) {
      headers["content-type"] ??= "application/json";
      body = JSON.stringify(options.json);
    } else if (options.form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(options.form).toString();
    } else if (options.bytes) {
      body = options.bytes as unknown as NonNullable<RequestInit["body"]>;
    } else if (options.multipart) {
      body = options.multipart;
    }
    const secrets = [...known, creds?.accessToken, creds?.refreshToken, creds?.appPassword];
    let response: Response;
    try {
      response = await fetchImpl(url, { method: options.method ?? (body ? "POST" : "GET"), headers, body });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "request failed";
      throw classify(
        {
          status: 0,
          code: "",
          message: redactSecrets(reason, secrets),
          retryAfterSeconds: null,
          resetAt: null,
        },
        label,
        now(),
      );
    }
    const raw = await response.text();
    let parsed: Body = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      // Not JSON: only the status is used.
    }
    if (response.ok || options.accept?.includes(response.status)) {
      return { status: response.status, headers: response.headers, body: parsed };
    }
    const facts = errorFacts(response.status, response.headers, parsed, now());
    facts.message = redactSecrets(facts.message, secrets);
    throw classify(facts, label, now());
  }
  return { call, now, sleep: deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))) };
}
export type Http = ReturnType<typeof createHttp>;

export const bearerHeader = (token: string) => ({ authorization: `Bearer ${token}` });
