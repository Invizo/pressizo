import { AiError, type AiErrorKind } from "./provider";

export type AiCallOptions = {
  /** The provider's name, for error messages. */
  name: string;
  /** From the server's configuration; paths are added to it. */
  baseUrl: string;
  /** What the provider's own error codes mean, where the status alone does not say. */
  codes?: Readonly<Record<string, AiErrorKind>>;
  /** Further headers, made for each call. */
  headers?: () => Record<string, string>;
  fetch?: typeof fetch | undefined;
  /** The limit for a suggestion; the checks use a shorter fixed one. */
  timeoutMs?: number | undefined;
};

/** Models that think first can take over a minute. Below the 100 seconds after which common proxies give up. */
const COMPLETE_TIMEOUT_MS = 90_000;
const CHECK_TIMEOUT_MS = 15_000;
/** An answer that arrives in pieces may take longer in all, as long as pieces keep coming. */
const STREAM_LIMIT_MS = 5 * 60_000;

type ErrorBody = {
  error?: {
    code?: unknown;
    type?: unknown;
    details?: { error_code?: unknown } | null;
    metadata?: { error_type?: unknown } | null;
    param?: unknown;
  } | null;
};

export type AiCaller = {
  /** A short read with the key, for checks and lists. */
  get(path: string, credential: string): Promise<unknown>;
  post(path: string, credential: string, body: unknown, limit?: "check"): Promise<unknown>;
  /** Posts and gives the JSON of each server-sent event, until the stream ends or says `[DONE]`. */
  stream(path: string, credential: string, body: unknown, signal?: AbortSignal): AsyncGenerator<unknown>;
  fail(kind: AiErrorKind): AiError;
  /** The error for an answer that failed, from its status and the codes in its body. */
  errorFor(status: number, body: unknown, retryAfter?: string | null): AiError;
};

/**
 * Calls one provider. Error text from the provider is never passed on: only the status and its short codes pick one
 * of our own plain messages, so the key, which providers sometimes echo back in part, cannot reach a person or a log.
 */
export function createCaller(options: AiCallOptions): AiCaller {
  const base = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const fail = (kind: AiErrorKind, retryAfterSeconds?: number, field?: string) =>
    new AiError(kind, options.name, retryAfterSeconds, field);

  function errorFor(status: number, body: unknown, retryAfter: string | null = null): AiError {
    const kind = codeKind(body, options.codes ?? {}) ?? statusKind(status);
    const wait = Number(retryAfter);
    const param = (body as ErrorBody | null | undefined)?.error?.param;
    return fail(
      kind,
      kind === "rate_limited" && Number.isFinite(wait) && wait > 0 ? wait : undefined,
      typeof param === "string" ? param : undefined,
    );
  }

  const headersFor = (credential: string, accept: string) => ({
    ...options.headers?.(),
    authorization: `Bearer ${credential}`,
    "content-type": "application/json",
    accept,
  });

  const connectionError = (error: unknown): AiError => {
    if (error instanceof AiError) return error;
    const name = error instanceof Error ? error.name : "";
    return fail(name === "TimeoutError" || name === "AbortError" ? "timeout" : "unreachable");
  };

  async function call(path: string, credential: string, init: RequestInit, timeoutMs: number) {
    let response: Response;
    let json: unknown;
    try {
      response = await doFetch(`${base}${path}`, {
        ...init,
        headers: headersFor(credential, "application/json"),
        // A redirect would carry the key to another host.
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      // Read inside the time limit too: some providers answer 200 at once and send the text much later.
      const text = await response.text();
      json = parse(text);
    } catch (error) {
      throw connectionError(error);
    }
    if (!response.ok) throw errorFor(response.status, json, response.headers.get("retry-after"));
    if (json === undefined) throw fail("unreachable");
    return json;
  }

  async function* stream(path: string, credential: string, body: unknown, signal?: AbortSignal) {
    // The wait for the next event is limited. Lines that only keep the connection open do not count as one.
    const quiet = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitAgain = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => quiet.abort(new DOMException("No answer in time", "TimeoutError")),
        options.timeoutMs ?? COMPLETE_TIMEOUT_MS,
      );
    };
    waitAgain();
    try {
      const response = await doFetch(`${base}${path}`, {
        method: "POST",
        body: JSON.stringify(body),
        headers: headersFor(credential, "text/event-stream"),
        redirect: "manual",
        signal: AbortSignal.any([
          quiet.signal,
          AbortSignal.timeout(STREAM_LIMIT_MS),
          ...(signal ? [signal] : []),
        ]),
      });
      if (!response.ok)
        throw errorFor(response.status, parse(await response.text()), response.headers.get("retry-after"));
      if (!response.body) throw fail("unreachable");
      for await (const data of eventData(response.body)) {
        if (data === "[DONE]") return;
        const json = parse(data);
        if (json === undefined) continue;
        waitAgain();
        yield json;
      }
    } catch (error) {
      throw connectionError(error);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get: (path, credential) => call(path, credential, { method: "GET" }, CHECK_TIMEOUT_MS),
    post: (path, credential, body, limit) =>
      call(
        path,
        credential,
        { method: "POST", body: JSON.stringify(body) },
        limit === "check" ? CHECK_TIMEOUT_MS : (options.timeoutMs ?? COMPLETE_TIMEOUT_MS),
      ),
    stream,
    fail: (kind) => fail(kind),
    errorFor,
  };
}

/** The `data` of each server-sent event. Comments (lines that start with a colon) and event names are left out. */
async function* eventData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let data: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (
        rest + (done ? `${decoder.decode()}\n\n` : decoder.decode(value, { stream: true }))
      ).split(/\r?\n/);
      rest = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        else if (line === "" && data.length > 0) {
          yield data.join("\n");
          data = [];
        }
      }
      if (done) return;
    }
  } finally {
    // Also when the reader of this generator stops early: the provider then stops writing.
    await reader.cancel().catch(() => undefined);
  }
}

/** The `id` of every entry in a `{ data: [...] }` list, sorted. Every provider here lists its models this way. */
export function modelIds(json: unknown): string[] {
  const data = (json as { data?: unknown } | null)?.data;
  const ids = (Array.isArray(data) ? data : [])
    .map((m: { id?: unknown } | null) => m?.id)
    .filter((id): id is string => typeof id === "string");
  return [...new Set(ids)].sort();
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function codeKind(body: unknown, codes: Readonly<Record<string, AiErrorKind>>): AiErrorKind | null {
  const error = (body as ErrorBody | null | undefined)?.error;
  // The most specific code first.
  const found = [error?.details?.error_code, error?.metadata?.error_type, error?.code, error?.type]
    .map(String)
    .find((code) => Object.hasOwn(codes, code));
  return found === undefined ? null : codes[found]!;
}

function statusKind(status: number): AiErrorKind {
  if (status === 401) return "invalid_key";
  if (status === 402) return "no_credit";
  if (status === 403) return "not_allowed";
  if (status === 404) return "model_unavailable";
  if (status === 408 || status === 504) return "timeout";
  if (status === 429) return "rate_limited";
  if (status >= 400 && status < 500) return "rejected";
  return "unreachable";
}
