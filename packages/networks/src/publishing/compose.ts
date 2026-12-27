import { NETWORK_LIMITS } from "../adapters/limits";
import { checkMediaForNetwork, type MediaFacts } from "../media-check";
import { NETWORK_NAMES, type NetworkId } from "../media-limits";

const limitsFor = (network: NetworkId) => NETWORK_LIMITS[network];

/** What a member may override for one network. Everything else comes from the main text. */
export type Variant = { text?: string; title?: string; privacy?: "public" | "unlisted" | "private" };
export type Variants = Partial<Record<NetworkId, Variant>>;

export type ComposeInput = {
  /** The networks of the selected accounts, each once. */
  networks: readonly NetworkId[];
  mainText: string;
  link: string | null;
  variants: Variants;
  media: readonly MediaFacts[];
  /** Added under the post by the same account. Checked only for `commentNetworks`; the others get the post alone. */
  firstComment?: string | null;
  commentNetworks?: readonly NetworkId[];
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
  /** Why this network cannot be sent to yet, in words for people. */
  problems: string[];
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
    const list: string[] = [];
    if (over)
      list.push(
        `${name} allows ${limits.text.max.toLocaleString("en-US")} characters. This is ${count.toLocaleString("en-US")}.`,
      );
    for (const issue of checkMediaForNetwork(network, input.media))
      list.push(needsMessage(network, issue.code, issue.message));
    if (!text.trim() && input.media.length === 0 && network !== "youtube" && network !== "instagram")
      list.push(`${name} needs some text or an image`);
    if (network === "instagram" && hashtags(text) > 30)
      list.push(`Instagram allows 30 hashtags. This has ${hashtags(text)}.`);
    let title: NetworkCheck["title"] = null;
    if (network === "youtube") {
      const value = (input.variants.youtube?.title ?? "").trim();
      const titleCount = Array.from(value).length;
      const titleMax = limits.title?.max ?? 100;
      title = { value, count: titleCount, max: titleMax, over: titleCount > titleMax };
      if (!value) list.push("YouTube needs a title");
      else if (title.over)
        list.push(
          `YouTube titles allow ${titleMax} characters. This is ${titleCount.toLocaleString("en-US")}.`,
        );
    }
    let comment: NetworkCheck["comment"] = null;
    if (input.firstComment?.trim() && input.commentNetworks?.includes(network)) {
      const commentCount = limits.comment.count(input.firstComment);
      comment = { count: commentCount, max: limits.comment.max, over: commentCount > limits.comment.max };
      if (comment.over)
        list.push(
          `${name} allows ${comment.max.toLocaleString("en-US")} characters in a comment. The first comment is ${commentCount.toLocaleString("en-US")}.`,
        );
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
      problems: list,
    };
    for (const message of list) problems.push({ network, message });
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
