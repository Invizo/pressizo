import { settingsText as t } from "../../lib/settings-text";

/** Saves one setting of the whole Studio. Answers what went wrong, or null. */
export async function putSetting(
  csrfToken: string,
  setting: "name" | "time-zone",
  body: object,
): Promise<string | null> {
  try {
    const res = await fetch(`/api/workspace/${setting}`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    if (res.ok) return null;
    return ((await res.json().catch(() => ({}))) as { message?: string }).message ?? t.noNetwork;
  } catch {
    return t.noNetwork;
  }
}

export const saveTimeZone = (csrfToken: string, timeZone: string) =>
  putSetting(csrfToken, "time-zone", { timeZone });

/** The zone this browser runs in. Call it after mounting: the server's own zone is another one. */
export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const zoneName = (zone: string): string => zone.replaceAll("_", " ");
