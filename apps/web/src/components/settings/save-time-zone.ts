import { settingsText as t } from "../../lib/settings-text";

/** Saves the Studio's time zone. Answers what went wrong, or null. */
export async function saveTimeZone(csrfToken: string, timeZone: string): Promise<string | null> {
  try {
    const res = await fetch("/api/workspace/time-zone", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify({ timeZone }),
      credentials: "same-origin",
    });
    if (res.ok) return null;
    return ((await res.json().catch(() => ({}))) as { message?: string }).message ?? t.noNetwork;
  } catch {
    return t.noNetwork;
  }
}

/** The zone this browser runs in. Call it after mounting: the server's own zone is another one. */
export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const zoneName = (zone: string): string => zone.replaceAll("_", " ");
