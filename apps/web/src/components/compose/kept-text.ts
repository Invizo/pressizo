import type { Draft } from "./draft";
import type { When } from "./when";

/**
 * What a member had written when they left Compose to connect an account. It waits in this browser tab only, under the
 * member's id, and is taken out once: by the form it goes back to, or by the next member who opens Compose here.
 */
export type KeptText = {
  /** The stored draft it belongs to and the state it was read in; null when nothing was stored yet. */
  id: string | null;
  revision: string | null;
  draft: Draft;
  when: When;
};

const PREFIX = "studio.compose.";

export function keepText(memberId: string, text: KeptText): void {
  try {
    sessionStorage.setItem(PREFIX + memberId, JSON.stringify(text));
  } catch {
    // Storage is off or full: the stored draft is still there.
  }
}

/** The kept text for this form, or null. A text that belongs to another draft stays where it is. */
export function takeText(memberId: string, draftId: string | null): KeptText | null {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(PREFIX) && key !== PREFIX + memberId) sessionStorage.removeItem(key);
    const kept = JSON.parse(sessionStorage.getItem(PREFIX + memberId) ?? "null") as KeptText | null;
    if (!kept?.draft || (draftId !== null && kept.id !== draftId)) return null;
    sessionStorage.removeItem(PREFIX + memberId);
    return kept;
  } catch {
    return null;
  }
}
