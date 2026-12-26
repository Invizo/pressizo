/** Sends a change of the team to the server, which decides whether this member may make it. */
export async function send(
  method: string,
  path: string,
  csrfToken: string,
  body?: unknown,
): Promise<{ ok: boolean; message?: string; data?: Record<string, unknown> }> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { message?: string };
    return res.ok ? { ok: true, data } : { ok: false, message: data.message };
  } catch {
    return { ok: false };
  }
}
