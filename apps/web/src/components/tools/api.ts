import { toolsText as t } from "../../lib/tools-text";

export type Reply<T> = { ok: true; data: T } | { ok: false; message: string; field: string | undefined };

/** Sends a change to the Studio. A failure always comes back with words to show, never as an exception. */
export async function send<T>(
  method: "PUT" | "POST" | "PATCH" | "DELETE",
  path: string,
  csrfToken: string,
  body?: unknown,
): Promise<Reply<T>> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: body === undefined ? null : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as T & { message?: string; field?: string };
    return res.ok ? { ok: true, data } : { ok: false, message: data.message ?? t.failed, field: data.field };
  } catch {
    return { ok: false, message: t.noNetwork, field: undefined };
  }
}
