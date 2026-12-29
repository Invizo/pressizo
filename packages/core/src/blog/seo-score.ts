import { slugFromTitle } from "./address";
import { plainLinks } from "./link-options";
import { SEARCH_TITLE_MAX } from "./seo";
import { wordCount } from "./stats";

export type SeoInput = {
  /** The word or phrase the post should be found for. */
  keyword: string;
  title: string;
  /** Stands in for the title in a search result. */
  seoTitle: string;
  slug: string;
  description: string;
  coverAlt: string;
  body: string;
  /** The address of the website, to tell its own links from others. */
  siteUrl: string | null;
};

export type SeoCheck = { id: string; ok: boolean; points: number; message: string };
export type SeoGroup = { id: "basic" | "additional" | "title" | "content"; checks: SeoCheck[] };
export type SeoReport = { score: number; groups: SeoGroup[] };
export type SeoTone = "ok" | "warn" | "crit";

const WORDS_WANTED = 600;
const START_WORDS = 100;
const DENSITY = { min: 0.5, max: 2.5 };
const ADDRESS_MAX = 75;
const PARAGRAPH_MAX = 120;
/** From this length on, a text needs headings to be scanned. */
const NEEDS_HEADINGS = 300;

export const toneOf = (score: number): SeoTone => (score > 80 ? "ok" : score > 50 ? "warn" : "crit");

/** Small letters and single spaces, so "Paper-Boat" and "paper boat" are the same. Every script keeps its letters. */
const plain = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const has = (text: string, phrase: string): boolean => ` ${plain(text)} `.includes(` ${phrase} `);

/** The text a visitor reads: no code, no addresses, no pictures, and links as their words. */
const readable = (body: string): string =>
  body
    .replace(/^```[\s\S]*?^```/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

function countOf(text: string, phrase: string): number {
  // Neighbours share the space between them, so each search starts at the end of the last word found.
  const within = ` ${plain(text)} `;
  let count = 0;
  for (
    let at = within.indexOf(` ${phrase} `);
    at >= 0;
    at = within.indexOf(` ${phrase} `, at + phrase.length + 1)
  )
    count++;
  return count;
}

const hostOf = (address: string): string | null => {
  try {
    return new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
};

function linksOf(body: string, siteUrl: string | null): { own: boolean; other: boolean } {
  const own = siteUrl ? hostOf(siteUrl) : null;
  const found = { own: false, other: false };
  for (const [, address] of body.matchAll(/(?<!!)\[[^\]]*\]\(\s*<?([^)\s>]+)/g)) {
    if (address!.startsWith("/")) found.own = true;
    else {
      const host = hostOf(address!);
      if (!host || address!.startsWith("mailto:")) continue;
      if (host === own) found.own = true;
      else found.other = true;
    }
  }
  return found;
}

/**
 * What helps a post to be found, checked against its own text only: nothing is asked of a search engine, so the score
 * is a checklist and no promise of a rank. The points of all checks add up to 100.
 */
export function seoReport(input: SeoInput): SeoReport {
  const body = plainLinks(input.body);
  const phrase = plain(input.keyword);
  const title = input.seoTitle.trim() || input.title.trim();
  const text = readable(body);
  const inWords = plain(text).split(" ").filter(Boolean);
  const words = wordCount(body);
  const start = inWords.slice(0, Math.max(START_WORDS, Math.ceil(inWords.length / 10))).join(" ");
  const headings = [...body.matchAll(/^#{2,3}\s+(.+)$/gm)].map((m) => m[1]!);
  const pictures = [...body.matchAll(/!\[([^\]]*)\]\(/g)].map((m) => m[1]!);
  const links = linksOf(body, input.siteUrl);
  const used = phrase ? countOf(text, phrase) : 0;
  const density = inWords.length === 0 ? 0 : (used * 100) / inWords.length;
  const address = slugFromTitle(input.keyword);
  const longest = Math.max(0, ...text.split(/\n\s*\n/).map(wordCount));

  const check = (id: string, points: number, ok: boolean, yes: string, no: string): SeoCheck => ({
    id,
    ok,
    points,
    message: ok ? yes : no,
  });
  /** Those that look for the keyword are listed only once there is one. */
  const withKeyword = (...checks: SeoCheck[]) => (phrase ? checks : []);

  const groups: SeoGroup[] = [
    {
      id: "basic",
      checks: [
        ...(phrase
          ? []
          : [check("keyword", 0, false, "", "Add a focus keyword to see how well the post covers it.")]),
        ...withKeyword(
          check(
            "inTitle",
            15,
            has(title, phrase),
            "The focus keyword is in the SEO title.",
            "Use the focus keyword in the SEO title.",
          ),
          check(
            "inDescription",
            8,
            has(input.description, phrase),
            "The focus keyword is in the description.",
            "Use the focus keyword in the description.",
          ),
          check(
            "inAddress",
            8,
            address === "" || `-${input.slug}-`.includes(`-${address}-`),
            address === ""
              ? "A permalink cannot hold the letters of this focus keyword, so it does not have to."
              : "The focus keyword is in the permalink.",
            "Use the focus keyword in the permalink.",
          ),
          check(
            "atStart",
            8,
            has(start, phrase),
            "The focus keyword is near the start of the text.",
            "Use the focus keyword near the start of the text.",
          ),
          check(
            "inText",
            8,
            used > 0,
            "The focus keyword is in the text.",
            "Use the focus keyword in the text.",
          ),
        ),
        check(
          "length",
          12,
          words >= WORDS_WANTED,
          `The text has ${words} words.`,
          `The text has ${words} ${words === 1 ? "word" : "words"}. Aim for ${WORDS_WANTED} or more.`,
        ),
      ],
    },
    {
      id: "additional",
      checks: [
        ...withKeyword(
          check(
            "inHeading",
            6,
            headings.some((h) => has(h, phrase)),
            "A subheading has the focus keyword.",
            "Use the focus keyword in an H2 or H3 subheading.",
          ),
          check(
            "inPicture",
            4,
            [input.coverAlt, ...pictures].some((alt) => has(alt, phrase)),
            "The description of a picture has the focus keyword.",
            "Describe a picture with the focus keyword, if that is what it shows.",
          ),
          check(
            "density",
            6,
            density >= DENSITY.min && density <= DENSITY.max,
            `The focus keyword is used ${times(used)}.`,
            density > DENSITY.max
              ? `The focus keyword is used ${times(used)}, which reads as too often.`
              : `The focus keyword is used ${times(used)}. Use it a little more.`,
          ),
        ),
        check(
          "address",
          3,
          input.slug !== "" && input.slug.length <= ADDRESS_MAX,
          "The permalink is short.",
          input.slug === "" ? "Write a permalink." : `Shorten the permalink to ${ADDRESS_MAX} characters.`,
        ),
        check(
          "linkOther",
          4,
          links.other,
          "The text links to another website.",
          "Link to a source on another website.",
        ),
        check(
          "linkOwn",
          5,
          links.own,
          "The text links to a page of your own website.",
          "Link to another page of your own website.",
        ),
      ],
    },
    {
      id: "title",
      checks: [
        ...withKeyword(
          check(
            "titleStart",
            4,
            has(plain(title).slice(0, Math.ceil(plain(title).length / 2) + phrase.length), phrase),
            "The SEO title starts with the focus keyword, or nearly.",
            "Move the focus keyword to the start of the SEO title.",
          ),
        ),
        check(
          "titleLength",
          3,
          title !== "" && title.length <= SEARCH_TITLE_MAX,
          "The SEO title is short enough to be shown whole.",
          title === ""
            ? "Write a title."
            : `The SEO title has ${title.length} characters. After about ${SEARCH_TITLE_MAX} it is cut off.`,
        ),
        check(
          "titleNumber",
          2,
          /\p{N}/u.test(title),
          "The SEO title has a number.",
          "A number in the SEO title can help, if the post has one to give.",
        ),
      ],
    },
    {
      id: "content",
      checks: [
        check(
          "paragraphs",
          2,
          words > 0 && longest <= PARAGRAPH_MAX,
          "The paragraphs are short.",
          words === 0
            ? "Write the text."
            : `One paragraph has ${longest} words. Split it, ${PARAGRAPH_MAX} is plenty.`,
        ),
        check(
          "headings",
          1,
          words > 0 && (words < NEEDS_HEADINGS || headings.length > 0),
          "The text is divided well enough.",
          words === 0 ? "Add subheadings once the text gets long." : "Divide the text with subheadings.",
        ),
        check("pictures", 1, pictures.length > 0, "The text has a picture.", "Add a picture to the text."),
      ],
    },
  ];
  const score = groups.flatMap((g) => g.checks).reduce((sum, c) => sum + (c.ok ? c.points : 0), 0);
  return { score, groups };
}

const times = (n: number) => (n === 1 ? "once" : `${n} times`);
