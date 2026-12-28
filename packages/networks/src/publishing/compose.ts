import { NETWORK_LIMITS } from "../adapters/limits";
import { checkMediaForNetwork, type MediaFacts, type MediaIssueCode } from "../media-check";
import { NETWORK_NAMES, type NetworkId } from "../media-limits";

const limitsFor = (network: NetworkId) => NETWORK_LIMITS[network];

/** What a member may override for one network. Everything else comes from the main text. */
export type Variant = {
  text?: string;
  title?: string;
  privacy?: "public" | "unlisted" | "private";
  /** Files of the post this network does not get. */
  leaveOut?: string[];
  /** The further parts of a thread, in order. Only the networks in `THREAD_NETWORKS` send them. */
  thread?: string[];
};
export type Variants = Partial<Record<NetworkId, Variant>>;

/** Networks where an account can answer its own post again and again, so a long text can go out as a thread. */
export const THREAD_NETWORKS: readonly NetworkId[] = ["x", "bluesky", "threads"];
/** Parts after the first one. */
export const MAX_THREAD = 24;

/** A file of the post. Without an id it cannot be left out on one network. */
export type ComposeFile = MediaFacts & { id?: string };

export type ComposeInput = {
  /** The networks of the selected accounts, each once. */
  networks: readonly NetworkId[];
  mainText: string;
  link: string | null;
  variants: Variants;
  media: readonly ComposeFile[];
  /** Added under the post by the same account. Checked only for `commentNetworks`; the others get the post alone. */
  firstComment?: string | null;
  commentNetworks?: readonly NetworkId[];
};

/** Something a network would refuse, with what the page needs to offer a way out. */
export type Issue = {
  kind: "text" | "empty" | "hashtags" | "title" | "comment" | "media" | "thread";
  message: string;
  /** For `media`: what is wrong, and the file at fault when it is one. */
  code?: MediaIssueCode;
  fileId?: string;
  /** For `thread`: the part at fault, counted from the first post, which is 1. */
  part?: number;
};

export type ThreadPart = {
  text: string;
  count: number;
  max: number;
  over: boolean;
  overflowFrom: number | null;
};

export type NetworkCheck = {
  network: NetworkId;
  /** The text this network will receive: its own version when there is one, else the main text. */
  text: string;
  usesVariant: boolean;
  count: number;
  max: number;
  over: boolean;
  /** Index into `text` (UTF-16) where the part over the limit starts; null when within the limit. */
  overflowFrom: number | null;
  /** YouTube only. */
  title: { value: string; count: number; max: number; over: boolean } | null;
  /** Null when there is no first comment, or this network does not get one. */
  comment: { count: number; max: number; over: boolean } | null;
  /** The further parts of its thread; empty when there is none. */
  thread: ThreadPart[];
  /** Why this network cannot be sent to yet, in words for people. */
  problems: string[];
  /** The same problems with what they are about. */
  issues: Issue[];
};

export type ComposeCheck = {
  byNetwork: Partial<Record<NetworkId, NetworkCheck>>;
  /** Every problem with the network named, in selection order. */
  problems: { network: NetworkId; message: string }[];
  ok: boolean;
};

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

/** The text a network receives. A version overrides the main text only for that network. */
export function textFor(network: NetworkId, mainText: string, variants: Variants): string {
  const own = variants[network]?.text;
  return own !== undefined && own.trim() !== "" ? own : mainText;
}

/**
 * Where the part over the limit starts. The text is cut at grapheme boundaries and the network's own
 * counting function decides how much fits, so X (links 23, emoji 2) and Bluesky (graphemes) are exact.
 */
export function overflowIndex(network: NetworkId, text: string, link: string | null): number | null {
  const { count, max } = limitsFor(network).text;
  if (count(text, link) <= max) return null;
  const ends = [0, ...Array.from(segmenter.segment(text), (s) => s.index + s.segment.length)];
  let lo = 0;
  let hi = ends.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (count(text.slice(0, ends[mid]), link) <= max) lo = mid;
    else hi = mid - 1;
  }
  return ends[lo]!;
}

/** The files a network receives: all of the post, without those its version leaves out. */
export function mediaFor<T extends { id?: string }>(
  network: NetworkId,
  media: readonly T[],
  variants: Variants,
): T[] {
  const out = variants[network]?.leaveOut;
  return out?.length ? media.filter((m) => !m.id || !out.includes(m.id)) : [...media];
}

/** The parts a network sends after its post, or none when it has no threads. */
export const threadFor = (network: NetworkId, variants: Variants): string[] =>
  THREAD_NETWORKS.includes(network)
    ? (variants[network]?.thread ?? []).filter((part) => part.trim() !== "")
    : [];

/** The end of the last full sentence, with its closing quote or bracket; 0 when there is none. */
const sentenceEnd = (text: string): number => {
  let end = 0;
  for (const m of text.matchAll(/[.!?\u2026\u3002\uff01\uff1f\u0964]+["'\u201d\u2019)\]]*(?=\s|$)/gu))
    end = m.index + m[0].length;
  return end;
};
const lineEnd = (text: string): number => Math.max(0, text.search(/\n[^\n]*$/u));
const wordEnd = (text: string): number => Math.max(0, text.search(/\s+\S*$/u));

export type Cut = { text: string; at: "sentence" | "word" | "character" };

/** The start of a text that fits the network, ended at the last full sentence, else at the last word. Null when all of it fits. */
export function cutToFit(network: NetworkId, text: string, link: string | null): Cut | null {
  const over = overflowIndex(network, text, link);
  if (over === null) return null;
  const fits = text.slice(0, over);
  // A sentence that ends exactly at the limit is a full one only when the text goes on with a space or a new line.
  const whole = /\s/u.test(text.charAt(over)) ? fits : fits.slice(0, wordEnd(fits));
  const sentence = sentenceEnd(whole);
  if (sentence > 0) return { text: whole.slice(0, sentence).trimEnd(), at: "sentence" };
  if (whole.trim()) return { text: whole.trimEnd(), at: "word" };
  return { text: fits, at: "character" };
}

/**
 * A text as the parts of a thread that each fit the network. A part ends at a paragraph or a full sentence when that
 * leaves it at least a third full, else at a word. The link goes with the first part.
 */
export function splitThread(network: NetworkId, text: string, link: string | null): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest && parts.length <= MAX_THREAD) {
    const over = overflowIndex(network, rest, parts.length === 0 ? link : null);
    if (over === null) return [...parts, rest];
    const fits = rest.slice(0, over);
    const whole = /\s/u.test(rest.charAt(over)) ? fits : fits.slice(0, wordEnd(fits));
    const enough = over / 3;
    const end =
      [whole.lastIndexOf("\n\n"), sentenceEnd(whole), lineEnd(whole), whole.trimEnd().length].find(
        (at) => at >= enough,
      ) || Math.max(over, 1);
    parts.push(rest.slice(0, end).trimEnd());
    rest = rest.slice(end).trimStart();
  }
  // More than a thread may have: the last part keeps the rest, and the check says that it is too long.
  if (rest) parts[parts.length - 1] += `\n\n${rest}`;
  return parts;
}

const hashtags = (text: string): number => (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;

const needsMessage = (network: NetworkId, code: string, fallback: string): string => {
  if (code !== "media_required") return fallback;
  return network === "youtube"
    ? "YouTube needs a video"
    : `${NETWORK_NAMES[network]} needs an image or video`;
};

export function checkComposition(input: ComposeInput): ComposeCheck {
  const byNetwork: ComposeCheck["byNetwork"] = {};
  const problems: ComposeCheck["problems"] = [];
  const seen = new Set<NetworkId>();
  for (const network of input.networks) {
    if (seen.has(network)) continue;
    seen.add(network);
    const limits = limitsFor(network);
    const name = NETWORK_NAMES[network];
    const text = textFor(network, input.mainText, input.variants);
    const count = limits.text.count(text, input.link);
    const over = count > limits.text.max;
    const issues: Issue[] = [];
    if (over)
      issues.push({
        kind: "text",
        message: `${name} allows ${limits.text.max.toLocaleString("en-US")} characters. This is ${count.toLocaleString("en-US")}.`,
      });
    const media = mediaFor(network, input.media, input.variants);
    for (const issue of checkMediaForNetwork(network, media)) {
      const fileId = issue.file && media.find((m) => m.name === issue.file)?.id;
      issues.push({
        kind: "media",
        message: needsMessage(network, issue.code, issue.message),
        code: issue.code,
        ...(fileId ? { fileId } : {}),
      });
    }
    if (!text.trim() && media.length === 0 && network !== "youtube" && network !== "instagram")
      issues.push({ kind: "empty", message: `${name} needs some text or an image` });
    if (network === "instagram" && hashtags(text) > 30)
      issues.push({
        kind: "hashtags",
        message: `Instagram allows 30 hashtags. This has ${hashtags(text)}.`,
      });
    let title: NetworkCheck["title"] = null;
    if (network === "youtube") {
      const value = (input.variants.youtube?.title ?? "").trim();
      const titleCount = Array.from(value).length;
      const titleMax = limits.title?.max ?? 100;
      title = { value, count: titleCount, max: titleMax, over: titleCount > titleMax };
      if (!value) issues.push({ kind: "title", message: "YouTube needs a title" });
      else if (title.over)
        issues.push({
          kind: "title",
          message: `YouTube titles allow ${titleMax} characters. This is ${titleCount.toLocaleString("en-US")}.`,
        });
    }
    const thread = threadFor(network, input.variants).map((part): ThreadPart => {
      const partCount = limits.text.count(part, null);
      return {
        text: part,
        count: partCount,
        max: limits.text.max,
        over: partCount > limits.text.max,
        overflowFrom: overflowIndex(network, part, null),
      };
    });
    thread.forEach((part, i) => {
      if (part.over)
        issues.push({
          kind: "thread",
          part: i + 2,
          message: `${name} allows ${part.max.toLocaleString("en-US")} characters. Part ${i + 2} of the thread is ${part.count.toLocaleString("en-US")}.`,
        });
    });
    if (thread.length > MAX_THREAD)
      issues.push({ kind: "thread", message: `A thread can have ${MAX_THREAD + 1} parts. Remove some.` });
    if (thread.length > 0 && input.commentNetworks && !input.commentNetworks.includes(network))
      issues.push({
        kind: "thread",
        message: `This Studio may not answer its own posts on ${name}, so it cannot send a thread there.`,
      });
    let comment: NetworkCheck["comment"] = null;
    if (input.firstComment?.trim() && input.commentNetworks?.includes(network)) {
      const commentCount = limits.comment.count(input.firstComment);
      comment = { count: commentCount, max: limits.comment.max, over: commentCount > limits.comment.max };
      if (comment.over)
        issues.push({
          kind: "comment",
          message: `${name} allows ${comment.max.toLocaleString("en-US")} characters in a comment. The first comment is ${commentCount.toLocaleString("en-US")}.`,
        });
    }
    byNetwork[network] = {
      network,
      text,
      usesVariant: text !== input.mainText,
      count,
      max: limits.text.max,
      over,
      overflowFrom: overflowIndex(network, text, input.link),
      title,
      comment,
      thread,
      problems: issues.map((i) => i.message),
      issues,
    };
    for (const { message } of issues) problems.push({ network, message });
  }
  return { byNetwork, problems, ok: problems.length === 0 };
}

/** A link a post may carry: web addresses only, so a `javascript:` or file address never reaches a network. */
export function cleanLink(
  value: string | null | undefined,
): { ok: true; url: string | null } | { ok: false } {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return { ok: true, url: null };
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false };
    return { ok: true, url: url.toString() };
  } catch {
    return { ok: false };
  }
}
