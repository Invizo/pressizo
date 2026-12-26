import { NETWORK_NAMES, type NetworkId } from "../media-limits";

/**
 * How to read each network's own metric names. Storage keeps the names exactly as the network sent them; this
 * table only says what each one means so Home can label it and add up engagement. A name that is not listed is
 * still shown, under its own name, and left out of the sums.
 *  - impressions: how often the post was shown (only some networks give it)
 *  - engagement: a reaction by a person (likes, replies, reposts, clicks...), added up for ranking
 *  - views: video or media views, shown but not counted as impressions
 *  - other: shown, not added (reach, rates, totals that would count a reaction twice)
 */
/** What a snapshot row holds: the network's own metric names and numbers, and why there are none when `unavailable`. */
export type StoredMetrics = { values: Record<string, number>; unavailable?: string };

export type MetricRole = "impressions" | "engagement" | "views" | "other";
export type MetricDef = { key: string; label: string; role: MetricRole };

const m = (key: string, label: string, role: MetricRole): MetricDef => ({ key, label, role });

export const NETWORK_METRICS: Record<NetworkId, MetricDef[]> = {
  x: [
    m("impression_count", "Impressions", "impressions"),
    m("like_count", "Likes", "engagement"),
    m("reply_count", "Replies", "engagement"),
    m("retweet_count", "Reposts", "engagement"),
    m("quote_count", "Quotes", "engagement"),
    m("bookmark_count", "Bookmarks", "engagement"),
    m("url_link_clicks", "Link clicks", "engagement"),
    m("user_profile_clicks", "Profile clicks", "engagement"),
  ],
  linkedin: [
    m("impressionCount", "Impressions", "impressions"),
    m("uniqueImpressionsCount", "Unique impressions", "other"),
    m("likeCount", "Likes", "engagement"),
    m("commentCount", "Comments", "engagement"),
    m("shareCount", "Shares", "engagement"),
    m("clickCount", "Clicks", "engagement"),
    m("totalLikes", "Likes", "engagement"),
    m("totalFirstLevelComments", "Comments", "engagement"),
    m("engagement", "Engagement rate", "other"),
  ],
  bluesky: [
    m("likeCount", "Likes", "engagement"),
    m("replyCount", "Replies", "engagement"),
    m("repostCount", "Reposts", "engagement"),
    m("quoteCount", "Quotes", "engagement"),
  ],
  facebook: [
    m("post_media_view", "Views", "views"),
    m("post_reactions_like_total", "Likes", "engagement"),
    m("post_reactions_love_total", "Loves", "engagement"),
    m("post_reactions_wow_total", "Wows", "engagement"),
  ],
  instagram: [
    m("views", "Views", "views"),
    m("reach", "Reach", "other"),
    m("likes", "Likes", "engagement"),
    m("comments", "Comments", "engagement"),
    m("shares", "Shares", "engagement"),
    m("saved", "Saves", "engagement"),
    m("total_interactions", "Total interactions", "other"),
  ],
  threads: [
    m("views", "Views", "views"),
    m("likes", "Likes", "engagement"),
    m("replies", "Replies", "engagement"),
    m("reposts", "Reposts", "engagement"),
    m("quotes", "Quotes", "engagement"),
    m("shares", "Shares", "engagement"),
  ],
  youtube: [
    m("viewCount", "Views", "views"),
    m("likeCount", "Likes", "engagement"),
    m("commentCount", "Comments", "engagement"),
    m("favoriteCount", "Favourites", "other"),
  ],
};

export type ReadMetrics = {
  /** Each number the network provided, under its own name and a plain label. */
  rows: { key: string; label: string; value: number }[];
  /** Null when the network does not provide it for this post: show "Not provided by <network>", never zero. */
  impressions: number | null;
  /** Sum of the reactions the network provided; null when it provided none. */
  engagement: number | null;
  /** The network's reason when it answered without numbers for this post. */
  unavailable: string | null;
};

export function readMetrics(network: NetworkId, stored: StoredMetrics): ReadMetrics {
  const defs = new Map(NETWORK_METRICS[network].map((d) => [d.key, d]));
  const rows = Object.entries(stored.values).map(([key, value]) => ({
    key,
    label: defs.get(key)?.label ?? key,
    value,
  }));
  const sum = (role: MetricRole) => {
    const found = rows.filter((r) => defs.get(r.key)?.role === role);
    return found.length === 0 ? null : found.reduce((a, r) => a + r.value, 0);
  };
  return {
    rows,
    impressions: sum("impressions"),
    engagement: sum("engagement"),
    unavailable: stored.unavailable ?? null,
  };
}

/** Whether the network ever gives impressions. */
export const providesImpressions = (network: NetworkId): boolean =>
  NETWORK_METRICS[network].some((d) => d.role === "impressions");

/** The words shown in place of a number the network does not provide. */
export const notProvidedBy = (network: NetworkId): string => `Not provided by ${NETWORK_NAMES[network]}`;
