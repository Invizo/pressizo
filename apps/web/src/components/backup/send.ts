import type { StorageItem } from "../../lib/backup-view";
import { backupText as t } from "../../lib/backup-text";

export type Answer = {
  ok: boolean;
  status: number;
  message: string;
  fields: Record<string, string>;
  data: Record<string, unknown> & { storage?: StorageItem };
};

/** One request to the backup routes. A lost connection is an answer too, so callers have one path. */
export async function send(
  csrfToken: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<Answer> {
  try {
    const res = await fetch(`/api/backup/${path}`, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as Answer["data"] & Partial<Answer>;
    return {
      ok: res.ok,
      status: res.status,
      message: data.message ?? t.noNetwork,
      fields: data.fields ?? {},
      data,
    };
  } catch {
    return { ok: false, status: 0, message: t.noNetwork, fields: {}, data: {} };
  }
}
