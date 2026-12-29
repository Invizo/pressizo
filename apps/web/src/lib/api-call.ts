export type ApiAnswer<T> =
  | { ok: true; data: T }
  /** `data` is the whole answer, for refusals that bring more than words. */
  | { ok: false; status: number; code: string; message: string; data: Record<string, unknown> };
export type ApiCall = { method?: string; body?: unknown; keepalive?: boolean };

/** One call to a route of the Studio. A failure always has words to show; without an answer its status is 0. */
export async function apiCall<T = Record<string, unknown>>(
  path: string,
  csrfToken: string,
  { method = "GET", body, keepalive }: ApiCall,
  failed: string,
): Promise<ApiAnswer<T>> {
  try {
    const res = await fetch(path, {
      method,
      credentials: "same-origin",
      keepalive,
      headers:
        method === "GET" ? undefined : { "content-type": "application/json", "x-csrf-token": csrfToken },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (res.ok) return { ok: true, data: data as T };
    const { error: code = "", message = failed } = data;
    return { ok: false, status: res.status, code, message, data };
  } catch {
    return { ok: false, status: 0, code: "", message: failed, data: {} };
  }
}
