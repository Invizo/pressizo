/** How each network counts the length of a post. */

const URL_PATTERN = /https?:\/\/[^\s]+/g;

/** Characters X counts as 1; everything else counts as 2 (docs.x.com counting characters). */
const X_LIGHT_RANGES: Array<[number, number]> = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247],
];
const xWeight = (codePoint: number) =>
  X_LIGHT_RANGES.some(([a, b]) => codePoint >= a && codePoint <= b) ? 1 : 2;

/** X: every link counts 23, other characters by weight. A link added after the text is joined with a space. */
export function xLength(text: string, link?: string | null): number {
  const full = link ? `${text}${text ? " " : ""}${link}` : text;
  let total = 0;
  let last = 0;
  const add = (part: string) => {
    for (const ch of part) total += xWeight(ch.codePointAt(0)!);
  };
  for (const match of full.matchAll(URL_PATTERN)) {
    add(full.slice(last, match.index));
    total += 23;
    last = match.index + match[0].length;
  }
  add(full.slice(last));
  return total;
}

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
/** Bluesky: user-perceived characters, so a family emoji is 1. */
export const graphemeLength = (text: string): number => {
  let n = 0;
  for (const _ of segmenter.segment(text)) n += 1;
  return n;
};

export const codePointLength = (text: string): number => Array.from(text).length;

/** Threads: 500, where emoji count as their UTF-8 bytes (developers.facebook.com/docs/threads/posts). */
export function threadsLength(text: string): number {
  let total = 0;
  for (const ch of text) {
    // Emoji and other pictographs are counted by bytes; letters of other scripts count once.
    total += /\p{Extended_Pictographic}/u.test(ch) ? Buffer.byteLength(ch, "utf8") : 1;
  }
  return total;
}

/** With a link the composer shows, the link is appended to the main text on networks that carry it in the text. */
export const withLink = (text: string, link?: string | null) =>
  link ? `${text}${text ? " " : ""}${link}` : text;
