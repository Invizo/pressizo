import { plainLinks } from "./link-options";

/** Words as the site counts them: link and image addresses are not words. */
export function wordCount(body: string): number {
  return plainLinks(body)
    .replace(/\]\([^)]*\)/g, "]")
    .split(/\s+/)
    .filter(Boolean).length;
}

/** The site's own rule: 200 words a minute, rounded up, never below one minute. */
export const readingMinutes = (body: string): number => Math.max(1, Math.ceil(wordCount(body) / 200));
