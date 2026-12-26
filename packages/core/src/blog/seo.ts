import { postUrl, type SiteProfile } from "../site/profile";

export const SEARCH_TITLE_MAX = 60;
export const SEARCH_DESCRIPTION_MAX = 160;

/** Cuts text the way a search page does: at a word, with three dots, so it never runs past `max` characters. */
export function truncateForSearch(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const room = max - 3;
  const cut = clean.slice(0, room);
  const space = cut.lastIndexOf(" ");
  const base = space > room * 0.6 ? cut.slice(0, space) : cut;
  return `${base.replace(/[\s.,;:!?-]+$/, "")}...`;
}

export type SearchPreview = { title: string; address: string; url: string; description: string };

/** What a search result for the post looks like: title, address and description. */
export function searchPreview(input: {
  site: Pick<SiteProfile, "siteUrl" | "postUrl"> | null;
  app: string;
  slug: string;
  title: string;
  description: string;
  fallbackTitle?: string;
}): SearchPreview {
  const slug = input.slug || "...";
  const url = input.site?.siteUrl ? postUrl(input.site, input.app, slug) : null;
  const [host, ...path] = url ? url.replace(/^https?:\/\//, "").split("/") : ["your site", slug];
  return {
    title: truncateForSearch(input.title.trim() || input.fallbackTitle || "Untitled post", SEARCH_TITLE_MAX),
    address: [host, ...path.filter(Boolean)].join(" › "),
    url: url ?? slug,
    description: truncateForSearch(input.description, SEARCH_DESCRIPTION_MAX),
  };
}

/** Tags typed as "a, b, c": trimmed, no blanks, no repeats, at most 20. */
export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(",")) {
    const tag = raw.trim().slice(0, 40);
    const key = tag.toLowerCase();
    if (tag && !seen.has(key)) {
      seen.add(key);
      out.push(tag);
    }
  }
  return out.slice(0, 20);
}
