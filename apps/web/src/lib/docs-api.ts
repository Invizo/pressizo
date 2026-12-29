import { docsText } from "./docs-text";

export type DocAnswer<T> =
  | { ok: true; data: T }
  /** `data` is the whole answer, for refusals that bring more than words. */
  | { ok: false; status: number; code: string; message: string; data: Record<string, unknown> };

/** One call to the routes of Docs. A failure always has words to show; without an answer its status is 0. */
export async function docCall<T = Record<string, unknown>>(
  path: string,
  csrfToken: string,
  { method = "GET", body, keepalive }: { method?: string; body?: unknown; keepalive?: boolean } = {},
): Promise<DocAnswer<T>> {
  try {
    const res = await fetch(`/api/marketing/docs${path}`, {
      method,
      credentials: "same-origin",
      keepalive,
      headers:
        method === "GET" ? undefined : { "content-type": "application/json", "x-csrf-token": csrfToken },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (res.ok) return { ok: true, data: data as T };
    const { error: code = "", message = docsText.failed } = data;
    return { ok: false, status: res.status, code, message, data };
  } catch {
    return { ok: false, status: 0, code: "", message: docsText.failed, data: {} };
  }
}
