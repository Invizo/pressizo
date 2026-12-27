import type { ComposeInitial } from "./composer";

/**
 * What a member had written when they left Compose to connect an account. It waits in this browser tab only, under the
 * member's id, and is taken out once: by the form it goes back to, or by the next member who opens Compose here.
 */
export type KeptText = Pick<
  ComposeInitial,
  "id" | "mainText" | "link" | "mediaIds" | "variants" | "firstComment" | "shortLinks"
> & {
  at: string;
};

const PREFIX = "studio.compose.";

export function keepText(memberId: string, text: KeptText): void {
  if (!text.mainText.trim() && !text.link.trim() && !text.firstComment?.trim() && text.mediaIds.length === 0)
    return;
  try {
    sessionStorage.setItem(PREFIX + memberId, JSON.stringify(text));
  } catch {
    // Storage is off or full: the page works as before, without the kept text.
  }
}

/** The kept text for this form, or null. A text that belongs to another draft stays where it is. */
export function takeText(memberId: string, draftId: string | null): KeptText | null {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(PREFIX) && key !== PREFIX + memberId) sessionStorage.removeItem(key);
    const kept = JSON.parse(sessionStorage.getItem(PREFIX + memberId) ?? "null") as KeptText | null;
    if (!kept || (draftId !== null && kept.id !== draftId)) return null;
    sessionStorage.removeItem(PREFIX + memberId);
    return kept;
  } catch {
    return null;
  }
}
