import { redactSecrets } from "./redact";
import { NetworkCallError, type Credentials, type Fetch } from "./types";

export type CallOptions = {
  method?: "GET" | "POST" | "DELETE";
  headers?: Record<string, string>;
  form?: Record<string, string>;
  json?: unknown;
  /** Values to remove from error text in addition to the patterns. */
  secrets?: (string | undefined)[];
};

/** A network answer whose shape is checked where it is read. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = any;

const REVOKED_CODES = new Set([
  "invalid_grant",
  "invalid_token",
  "InvalidToken",
  "ExpiredToken",
  "AuthenticationRequired",
  "revoked_token",
]);

/** The few fields of an error body we read; everything else is dropped so a token in a body cannot reach a message. */
function errorSummary(body: Body): { code: string; text: string; numeric: number | null } {
  const err = body && typeof body === "object" ? body : {};
  const nested = err.error && typeof err.error === "object" ? err.error : null;
  const code = String(nested?.type ?? (typeof err.error === "string" ? err.error : (err.code ?? "")) ?? "");
  const text = String(
    nested?.message ?? err.error_description ?? err.message ?? err.detail ?? err.title ?? "",
  ).slice(0, 200);
  const numeric = Number(nested?.code ?? NaN);
  return { code, text, numeric: Number.isFinite(numeric) ? numeric : null };
}

export const basicAuth = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** One call to a network, answering parsed JSON or throwing a NetworkCallError that holds no credential. */
export async function callNetwork<T = Body>(
  fetchImpl: Fetch,
  label: string,
  url: string,
  options: CallOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json", ...options.headers };
  let body: string | undefined;
  if (options.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.form).toString();
  } else if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.json);
  }
  let response: Response;
  try {
    response = await fetchImpl(url, { method: options.method ?? (body ? "POST" : "GET"), headers, body });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "request failed";
    throw new NetworkCallError(
      `${label} could not be reached: ${redactSecrets(reason, options.secrets ?? [])}`,
      0,
      false,
    );
  }
  const text = await response.text();
  let parsed: Body = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON (an HTML error page, for example): only the status is used.
  }
  if (!response.ok) {
    const { code, text: detail, numeric } = errorSummary(parsed);
    const revoked =
      response.status === 401 ||
      REVOKED_CODES.has(code) ||
      numeric === 190 ||
      (response.status === 400 && /expired|revoked|invalid.*token/i.test(detail));
    const safe = redactSecrets(detail || `status ${response.status}`, options.secrets ?? []);
    throw new NetworkCallError(`${label} answered ${response.status}: ${safe}`, response.status, revoked);
  }
  return parsed as T;
}

export const expiresAtFrom = (now: Date, seconds: unknown): string | undefined => {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? new Date(now.getTime() + n * 1000).toISOString() : undefined;
};

export const secretsOf = (c: Credentials | undefined, extra: (string | undefined)[] = []) => [
  c?.accessToken,
  c?.refreshToken,
  c?.appPassword,
  ...extra,
];
