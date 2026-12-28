export type SendResult = { ok: boolean; message?: string; data?: Record<string, unknown> };

export async function send(
  path: string,
  csrfToken: string,
  body?: unknown,
  method: "POST" | "PATCH" | "DELETE" = "POST",
): Promise<SendResult> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify(body ?? {}),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { message?: string };
    return res.ok ? { ok: true, data } : { ok: false, message: data.message, data };
  } catch {
    return { ok: false };
  }
}
