import { followerSnapshots, metricSnapshots, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { clicksOf } from "@studio/core/links/short-links";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { dayIn } from "@studio/core/schedule/slots";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import { NETWORK_NAMES, type NetworkId } from "../media-limits";
import { nowOf, type PublishDeps } from "../publishing/types";
import { requireAnalytics } from "./access";
import { daysOf, followerGrowth, type DaySeries } from "./daily";
import { providesImpressions, readMetrics, type StoredMetrics } from "./metric-names";
import type { Period } from "./numbers";

const DAY_MS = 86_400_000;
const WINDOW_RANK = { "1h": 1, "24h": 2, "7d": 3 } as const;

export type NetworkEngagement = {
  network: NetworkId;
  name: string;
  /** Published posts in the period. */
  posts: number;
  /** Posts that have at least one reading. */
  withReadings: number;
  /** Null when the network does not provide impressions: show "Not provided by <network>". */
  impressions: number | null;
  /** Null when no post of this network has a reading yet. */
  engagement: number | null;
  providesImpressions: boolean;
};

export type TopPost = {
  deliveryId: string;
  postId: string;
  network: NetworkId;
  networkName: string;
  accountName: string;
  textStart: string;
  publishedAt: Date;
  window: "1h" | "24h" | "7d";
  engagement: number;
  impressions: number | null;
  /** Clicks on this post's short links; null when it was sent without any. */
  clicks: number | null;
  /** Every number the network provided, under its own name. */
  rows: { key: string; label: string; value: number }[];
};

export type FollowerSeries = {
  accountId: string;
  network: NetworkId;
  accountName: string;
  points: { day: string; followers: number }[];
};

export type Engagement = {
  days: Period;
  byNetwork: NetworkEngagement[];
  topPosts: TopPost[];
  followers: FollowerSeries[];
  /** Engagement per network, on the day each post went out. Empty without a `zone`, like `growth`. */
  daily: { days: string[]; series: DaySeries<NetworkId>[] };
  /** Followers gained or lost per network since the first reading of the period, for the days in `daily`. */
  growth: DaySeries<NetworkId>[];
  publishedPosts: number;
  postsWithoutReadings: number;
  /** When the newest reading or follower count was taken; null when there is none. */
  updatedAt: Date | null;
};

/**
 * Social engagement for the period: for each published post the latest reading (7 day, else 24 hour, else 1 hour),
 * totals per network, the top 5 posts by engagement and the follower counts per account. Only numbers the
 * networks gave are used; a metric a network does not provide stays null.
 */
export async function engagementFor(
  deps: PublishDeps,
  session: GuardSession,
  options: {
    days: Period;
    app: string | null;
    now?: Date;
    /** Whose days `daily` counts in. */ zone?: string;
  },
): Promise<Engagement> {
  requireAnalytics(session);
  const db = deps.media.db;
  const now = options.now ?? nowOf(deps);
  const from = new Date(now.getTime() - options.days * DAY_MS);
  const visible = new Map(
    (await listAccounts(deps.accounts, session.member.appScope))
      .filter((a) => !options.app || a.apps.includes(options.app))
      .map((a) => [a.id, a]),
  );
  const empty: Engagement = {
    days: options.days,
    byNetwork: [],
    topPosts: [],
    followers: [],
    daily: { days: [], series: [] },
    growth: [],
    publishedPosts: 0,
    postsWithoutReadings: 0,
    updatedAt: null,
  };
  if (visible.size === 0) return empty;
  const ids = [...visible.keys()];

  const rows = await db
    .select({ d: socialDeliveries, p: socialPosts })
    .from(socialDeliveries)
    .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
    .where(
      and(
        inArray(socialDeliveries.accountId, ids),
        eq(socialDeliveries.status, "published"),
        gte(socialDeliveries.publishedAt, from),
        lt(socialDeliveries.publishedAt, now),
      ),
    );
  const snaps =
    rows.length === 0
      ? []
      : await db
          .select()
          .from(metricSnapshots)
          .where(
            inArray(
              metricSnapshots.deliveryId,
              rows.map((r) => r.d.id),
            ),
          );
  const clicks = await clicksOf(
    db,
    rows.map((r) => r.d.id),
  );
  const latest = new Map<string, (typeof snaps)[number]>();
  for (const s of snaps) {
    const cur = latest.get(s.deliveryId);
    if (!cur || WINDOW_RANK[s.window] > WINDOW_RANK[cur.window]) latest.set(s.deliveryId, s);
  }

  const nets = new Map<NetworkId, NetworkEngagement>();
  const top: TopPost[] = [];
  const { zone } = options;
  const dayList = zone ? daysOf(from, now, zone) : [];
  const perDay = new Map<NetworkId, Map<string, number | null>>();
  /** Null (a post went out, no reading yet) gives way to the first number of that day. */
  const addToDay = (network: NetworkId, at: Date, engagement: number | null) => {
    if (!zone) return;
    const counts = perDay.get(network) ?? new Map<string, number | null>();
    perDay.set(network, counts);
    const day = dayIn(at, zone);
    const known = counts.get(day) ?? null;
    counts.set(day, engagement === null ? known : (known ?? 0) + engagement);
  };
  let newest: Date | null = null;
  const bump = (d: Date) => {
    if (!newest || d > newest) newest = d;
  };
  for (const { d, p } of rows) {
    const account = visible.get(d.accountId)!;
    const n =
      nets.get(account.network) ??
      ({
        network: account.network,
        name: NETWORK_NAMES[account.network],
        posts: 0,
        withReadings: 0,
        impressions: null,
        engagement: null,
        providesImpressions: providesImpressions(account.network),
      } satisfies NetworkEngagement);
    nets.set(account.network, n);
    n.posts++;
    const snap = latest.get(d.id);
    const read = snap ? readMetrics(account.network, snap.metrics as StoredMetrics) : null;
    addToDay(account.network, d.publishedAt!, read && !read.unavailable ? read.engagement : null);
    if (!snap || !read) continue;
    bump(snap.takenAt);
    if (read.unavailable) continue;
    n.withReadings++;
    if (read.impressions !== null) n.impressions = (n.impressions ?? 0) + read.impressions;
    if (read.engagement !== null) {
      n.engagement = (n.engagement ?? 0) + read.engagement;
      top.push({
        deliveryId: d.id,
        postId: p.id,
        network: account.network,
        networkName: NETWORK_NAMES[account.network],
        accountName: account.name,
        textStart: p.mainText.replace(/\s+/g, " ").trim().slice(0, 90),
        publishedAt: d.publishedAt!,
        window: snap.window,
        engagement: read.engagement,
        impressions: read.impressions,
        clicks: clicks.get(d.id) ?? null,
        rows: read.rows,
      });
    }
  }

  const fsnaps = await db
    .select()
    .from(followerSnapshots)
    .where(
      and(
        inArray(followerSnapshots.accountId, ids),
        gte(followerSnapshots.takenAt, new Date(from.getTime() - DAY_MS)),
        lt(followerSnapshots.takenAt, new Date(now.getTime() + DAY_MS)),
      ),
    );
  const series = new Map<string, FollowerSeries>();
  for (const f of fsnaps.sort((a, b) => a.day.localeCompare(b.day))) {
    const a = visible.get(f.accountId)!;
    const s = series.get(a.id) ?? { accountId: a.id, network: a.network, accountName: a.name, points: [] };
    s.points.push({ day: f.day, followers: f.followers });
    series.set(a.id, s);
    bump(f.takenAt);
  }

  const followers = [...series.values()].sort((a, b) => a.accountName.localeCompare(b.accountName));
  const byName = <T extends { name: string }>(list: T[]) => list.sort((a, b) => a.name.localeCompare(b.name));
  const readings = [...nets.values()].reduce((a, n) => a + n.withReadings, 0);
  return {
    days: options.days,
    byNetwork: byName([...nets.values()]),
    topPosts: top.sort((a, b) => b.engagement - a.engagement).slice(0, 5),
    followers,
    daily: {
      days: dayList,
      series: byName(
        [...perDay].map(([key, counts]) => ({
          key,
          name: NETWORK_NAMES[key],
          values: dayList.map((day) => (counts.has(day) ? counts.get(day)! : 0)),
        })),
      ),
    },
    growth: zone ? byName(followerGrowth(followers, dayList, NETWORK_NAMES)) : [],
    publishedPosts: rows.length,
    postsWithoutReadings: rows.length - readings,
    updatedAt: newest,
  };
}
