/**
 * Markdown has no place for how a link opens or what it is worth to a search engine. Such a link is kept as the tag it
 * becomes, `<a href="..." rel="nofollow">text</a>`; one without options stays `[text](address)`. This file is the only
 * one that writes and reads the tag. What it does not know is not a link: the renderers then show it as text.
 */
export const LINK_OPTIONS = ["newTab", "nofollow", "sponsored", "ugc"] as const;
export type LinkOption = (typeof LINK_OPTIONS)[number];
export type LinkOptions = Record<LinkOption, boolean>;
export type LinkTag = {
  href: string;
  title: string | null;
  options: LinkOptions;
  /** The words for `rel`, in one order. A link that opens a new tab always has noopener. */
  rel: string;
  /** Characters of the opening tag. */
  length: number;
};

/** noreferrer is read and kept, but never written: partner programmes count visitors by the page they came from. */
const REL = ["noopener", "noreferrer", "nofollow", "sponsored", "ugc"];
const TAG = /<a((?:\s+[a-z]+="[^"<>]*")+)\s*>/iy;
const ADDRESS = /^(?:https?:\/\/|mailto:|\/|#)/i;

const SIGNS: [string, string][] = [
  ["&", "&amp;"],
  ['"', "&quot;"],
  ["<", "&lt;"],
  [">", "&gt;"],
];
const encode = (text: string) => SIGNS.reduce((out, [sign, name]) => out.replaceAll(sign, name), text);
/** null for a name this file does not write, so nothing can hide behind one. */
function decode(text: string): string | null {
  if (/&(?!(?:amp|quot|lt|gt);)(?:#|[a-z0-9]+;)/i.test(text)) return null;
  return SIGNS.toReversed().reduce((out, [sign, name]) => out.replaceAll(name, sign), text);
}

const relOf = (options: Partial<LinkOptions>, more: readonly string[] = []): string =>
  REL.filter(
    (word) => more.includes(word) || (word === "noopener" ? options.newTab : options[word as LinkOption]),
  ).join(" ");

/** The opening tag of a link, or null when it has no option and Markdown can hold it. */
export function linkTag(
  link: { href: string; title?: string | null },
  options: Partial<LinkOptions>,
): string | null {
  if (!LINK_OPTIONS.some((o) => options[o])) return null;
  const title = link.title ? ` title="${encode(link.title)}"` : "";
  const target = options.newTab ? ' target="_blank"' : "";
  return `<a href="${encode(link.href)}"${title}${target} rel="${relOf(options)}">`;
}

/** The opening tag that starts at `at`, or null when there is none or it holds anything else. */
export function readLinkTag(text: string, at = 0): LinkTag | null {
  TAG.lastIndex = at;
  const found = TAG.exec(text);
  if (!found) return null;
  const given = new Map<string, string>();
  for (const [, name, value] of found[1]!.matchAll(/([a-z]+)="([^"]*)"/gi)) {
    const plain = decode(value!);
    if (plain === null || given.has(name!.toLowerCase())) return null;
    given.set(name!.toLowerCase(), plain);
  }
  const { href, title = null, target, rel = "", ...others } = Object.fromEntries(given);
  const words = rel.toLowerCase().split(/\s+/).filter(Boolean);
  if (Object.keys(others).length > 0 || !href || !ADDRESS.test(href)) return null;
  if ((target !== undefined && target !== "_blank") || words.some((w) => !REL.includes(w))) return null;
  const options = {
    newTab: target === "_blank",
    nofollow: words.includes("nofollow"),
    sponsored: words.includes("sponsored"),
    ugc: words.includes("ugc"),
  };
  return { href, title, options, rel: relOf(options, words), length: found[0].length };
}

/** Whether another such tag starts here. A link holds no link, so the search for its end stops there. */
export function startsLinkTag(text: string, at: number): boolean {
  return /\s/.test(text[at + 2] ?? "") && text.slice(at, at + 2).toLowerCase() === "<a";
}

/** The text with these links as plain Markdown links, for everything that only counts words and addresses. */
export function plainLinks(text: string): string {
  return text.replace(/(<a\s[^<>]*>)((?:(?!<a\s)[\s\S])*?)<\/a>/gi, (all, tag: string, words: string) => {
    const link = readLinkTag(tag);
    return link ? `[${words}](${link.href.replace(/\s/g, "%20").replaceAll(")", "%29")})` : all;
  });
}
