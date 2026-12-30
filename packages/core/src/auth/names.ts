export const NAME_MAX = 80;
/** Control characters, line and paragraph separators, and the marks that reverse the order text is shown in. */
export const UNWANTED = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

/** A person's name without the spaces around it, or null for one the Studio does not take. An empty one is "". */
export function cleanName(raw: unknown): string | null {
  const name = typeof raw === "string" ? raw.trim() : null;
  return name === null || UNWANTED.test(name) || [...name].length > NAME_MAX ? null : name;
}
