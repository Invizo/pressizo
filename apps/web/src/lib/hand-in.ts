/**
 * A page that stores typing after a pause hands it in before the assistant reads or changes anything, so the
 * assistant sees the newest text and a late autosave does not write over a change.
 */
const EVENT = "studio:hand-in";
type Wait = (stored: Promise<unknown>) => void;

/** Resolves when every open page has stored what was typed. */
export async function handIn(): Promise<void> {
  const stored: Promise<unknown>[] = [];
  window.dispatchEvent(new CustomEvent<Wait>(EVENT, { detail: (promise) => stored.push(promise) }));
  await Promise.allSettled(stored);
}

/** Registers a page's way to store its typing. Returns the function that ends it. */
export function onHandIn(store: () => Promise<unknown>): () => void {
  const listener = (event: Event) => (event as CustomEvent<Wait>).detail(store());
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
