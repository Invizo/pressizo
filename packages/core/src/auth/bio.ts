import { UNWANTED } from "./names";

export const BIO_MAX = 400;
const ADDRESS = /[^\s@]+@[^\s@]+\.[^\s@]+/;

export type CleanBio = { ok: true; bio: string } | { ok: false; reason: "text" | "address" };

/** What a member says about themselves, as one paragraph. An empty one takes it back. */
export function cleanBio(raw: unknown): CleanBio {
  const bio = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : null;
  if (bio === null || UNWANTED.test(bio) || [...bio].length > BIO_MAX) return { ok: false, reason: "text" };
  // It stands on public pages, where programs collect addresses.
  return ADDRESS.test(bio) ? { ok: false, reason: "address" } : { ok: true, bio };
}
