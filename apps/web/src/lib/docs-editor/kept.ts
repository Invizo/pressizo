import type { Kept } from "./sync";

/**
 * Text that could not be saved yet waits in this browser, under the member and the doc. Every open page has its own
 * number, so two tabs of one doc do not write over each other. A page takes over what a closed one left.
 */

const PREFIX = "studio-doc.";
const DAYS = 30;
type Stored = Kept & { at: number };

const keyOf = (memberId: string, docId: string, client: string) => `${PREFIX}${memberId}.${docId}.${client}`;

export function newClient(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
}

/** False when this browser cannot keep it: storage is off or full. */
export function keepSteps(memberId: string, docId: string, client: string, kept: Kept | null): boolean {
  try {
    const key = keyOf(memberId, docId, client);
    if (kept) localStorage.setItem(key, JSON.stringify({ ...kept, at: Date.now() } satisfies Stored));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** What closed pages left for this doc, the oldest first. */
function leftFor(memberId: string, docId: string): Stored[] {
  const found: Stored[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PREFIX)) continue;
      const kept = JSON.parse(localStorage.getItem(key) ?? "null") as Stored | null;
      if (!kept?.client || Date.now() - kept.at > DAYS * 86_400_000) localStorage.removeItem(key);
      else if (key === keyOf(memberId, docId, kept.client)) found.push(kept);
    }
  } catch {
    // Storage is off, or somebody else wrote there.
  }
  return found.sort((a, b) => a.at - b.at);
}

const TAB = "studio-doc-tab";

/**
 * Holds the number of a page as long as it is open. False when another tab has it. Browsers only have locks on a safe
 * address; elsewhere a page trusts what its own tab wrote down.
 */
async function hold(client: string): Promise<boolean> {
  if (!navigator.locks) {
    try {
      return sessionStorage.getItem(TAB) === client;
    } catch {
      return false;
    }
  }
  return new Promise((done) => {
    navigator.locks
      .request(`studio-doc-${client}`, { ifAvailable: true }, (lock) => {
        done(lock !== null);
        // The browser gives it back when the page closes.
        return lock ? new Promise<void>((end) => releases.set(client, end)) : undefined;
      })
      .catch(() => done(false));
  });
}
const releases = new Map<string, () => void>();
export const letGo = (client: string): void => {
  releases.get(client)?.();
  releases.delete(client);
};

/** The number for a page that opens now, with the text a closed page left behind for it. */
export async function startPage(
  memberId: string,
  docId: string,
): Promise<{ client: string; kept: Kept | null }> {
  for (const kept of leftFor(memberId, docId))
    if (await hold(kept.client)) return { client: kept.client, kept };
  const client = newClient();
  try {
    sessionStorage.setItem(TAB, client);
  } catch {
    // Then this page just cannot be taken over without locks.
  }
  await hold(client);
  return { client, kept: null };
}
