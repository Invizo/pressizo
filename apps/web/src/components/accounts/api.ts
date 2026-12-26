import { accountsText as t } from "../../lib/accounts-text";

export type Result = { ok: boolean; message?: string; data?: Record<string, unknown> };

/** One call to the Studio from the Accounts page. A failure always comes back with words to show. */
export async function call(method: string, path: string, csrfToken: string, body?: unknown): Promise<Result> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { message?: string };
    return res.ok ? { ok: true, data } : { ok: false, message: data.message ?? t.failed };
  } catch {
    return { ok: false, message: t.noNetwork };
  }
}

/** Leaves for the network's own sign-in. Comes back only when that could not be started, with the reason. */
export async function leaveForSignIn(network: string, csrfToken: string): Promise<string | null> {
  const result = await call("POST", "/api/accounts/connect", csrfToken, { network });
  if (!result.ok || typeof result.data?.url !== "string") return result.message ?? t.failed;
  window.location.assign(result.data.url);
  return null;
}
