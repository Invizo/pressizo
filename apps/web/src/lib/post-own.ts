import { settingsText } from "./settings-text";

export type OwnAnswer<T> = { ok: true; data: T } | { ok: false; message: string };

/** Posts a change to the member's own account. A failure always has words to show. */
export async function postOwn<T = Record<string, unknown>>(
  path: string,
  csrfToken: string,
  body: unknown,
): Promise<OwnAnswer<T>> {
  const file = body instanceof Blob;
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: {
        "content-type": file ? body.type || "application/octet-stream" : "application/json",
        "x-csrf-token": csrfToken,
      },
      body: file ? body : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as T & { message?: string };
    return res.ok ? { ok: true, data } : { ok: false, message: data.message ?? settingsText.noNetwork };
  } catch {
    return { ok: false, message: settingsText.noNetwork };
  }
}
