import { activityLog, apps, posts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { sitesFor, sitesOfPosts } from "@studio/core/blog/sites";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { scopeCondition } from "@studio/core/rbac/scope";
import { dayIn } from "@studio/core/schedule/slots";
import { and, between, eq, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import { NETWORK_NAMES, type NetworkId } from "../media-limits";
import { nowOf, type PublishDeps } from "../publishing/types";
import { requireAnalytics } from "./access";
import { daysOf, type DaySeries } from "./daily";

export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The four numbers Home shows. `scheduled` counts what is planned to go out in the period (see `windowOf`). */
export type Figures = { blogVisible: number; socialPublished: number; failed: number; scheduled: number };
export type ChannelFigures = { published: number; failed: number; scheduled: number };
export type Channel = "blog" | NetworkId;

export type PublishingNumbers = {
  days: Period;
  app: string | null;
  /** The period shown: `from` to `to` (now). The comparison period is the same length just before `from`. */
  from: Date;
  to: Date;
  previousFrom: Date;
  current: Figures;
  previous: Figures;
  byApp: { app: string; name: string; current: Figures; previous: Figures }[];
  /** The blog and each network that has any number in either period. */
  byNetwork: { channel: Channel; name: string; current: ChannelFigures; previous: ChannelFigures }[];
  /** Published posts per day and channel, for the channels that published in the period. Empty without a `zone`. */
  daily: { days: string[]; series: DaySeries<Channel>[] };
  /** False when there is nothing at all to show (a fresh install). */
  hasData: boolean;
  updatedAt: Date;
};

type Kind = "published" | "failed" | "scheduled";
type Event = { channel: Channel; apps: string[]; kind: Kind; at: Date; key: string };
type Slot = "current" | "previous" | null;

const zero = (): Figures => ({ blogVisible: 0, socialPublished: 0, failed: 0, scheduled: 0 });
const zeroChannel = (): ChannelFigures => ({ published: 0, failed: 0, scheduled: 0 });

/**
 * Which period an event belongs to. Published and failed events look back: the last N days is current, the N
 * days before that is previous. Scheduled events look ahead: what is planned for the next N days is current and
 * what was planned for the N days just ended is previous, so the two are the same length and comparable.
 */
export function windowOf(kind: Kind, at: Date, now: Date, days: number): Slot {
  const span = days * DAY_MS;
  const t = at.getTime();
  const n = now.getTime();
  if (kind === "scheduled") {
    if (t >= n && t < n + span) return "current";
    if (t >= n - span && t < n) return "previous";
    return null;
  }
  if (t >= n - span && t < n) return "current";
  if (t >= n - 2 * span && t < n - span) return "previous";
  return null;
}

/**
 * Publishing numbers for the last 7, 30 or 90 days with the previous period of the same length, in total, per
 * app and per network. Counts come from the Studio's own tables: the activity log for blog posts made visible
 * (and failed), deliveries for social posts. A scoped member only gets their apps' accounts and posts. A post
 * on an account shared by several apps counts once in the totals and once for each app in the per-app rows.
 */
export async function publishingNumbers(
  deps: PublishDeps,
  session: GuardSession,
  options: {
    days: Period;
    app: string | null;
    now?: Date;
    /** Whose days `daily` counts in. */ zone?: string;
  },
): Promise<PublishingNumbers> {
  requireAnalytics(session);
  const db = deps.media.db;
  const now = options.now ?? nowOf(deps);
  const { days } = options;
  const span = days * DAY_MS;
  const earliest = new Date(now.getTime() - 2 * span);
  const latest = new Date(now.getTime() + span);
  const events: Event[] = [];

  // Blog: the activity log says when a post was made visible or failed to be.
  const blogRows = await db
    .select({
      id: activityLog.id,
      action: activityLog.action,
      at: activityLog.at,
      app: activityLog.appSlug,
      post: activityLog.targetId,
    })
    .from(activityLog)
    .where(
      and(
        inArray(activityLog.action, ["post.made_visible", "post.publish_failed"]),
        gte(activityLog.at, earliest),
        lt(activityLog.at, now),
        scopeCondition(session, activityLog.appSlug),
      ),
    );
  const plannedBlog = await db
    .select({ id: posts.id, app: posts.appSlug, at: posts.scheduledAt })
    .from(posts)
    .where(
      and(
        isNull(posts.deletedAt),
        inArray(posts.status, ["scheduled", "visible", "failed"]),
        between(posts.scheduledAt, new Date(now.getTime() - span), new Date(latest.getTime() - 1)),
        scopeCondition(session, posts.appSlug),
      ),
    );
  const more = await sitesOfPosts(
    db,
    [...blogRows.map((r) => r.post), ...plannedBlog.map((r) => r.id)].filter(
      (id) => id && UUID.test(id),
    ) as string[],
  );
  /** The websites of a post, without those the member cannot reach. */
  const sitesOfPost = (main: string, id: string | null) => [
    ...new Set([main, ...sitesFor(session, more.get(id ?? "") ?? []).sites.map((s) => s.app)]),
  ];
  for (const r of blogRows)
    if (r.app)
      events.push({
        channel: "blog",
        apps: sitesOfPost(r.app, r.post),
        kind: r.action === "post.made_visible" ? "published" : "failed",
        at: r.at,
        key: `log-${r.id}`,
      });
  for (const r of plannedBlog)
    if (r.at)
      events.push({
        channel: "blog",
        apps: sitesOfPost(r.app, r.id),
        kind: "scheduled",
        at: r.at,
        key: `blog-${r.id}`,
      });

  // Social: one event per delivery (one post on one account).
  const visible = new Map((await listAccounts(deps.accounts, session.member.appScope)).map((a) => [a.id, a]));
  if (visible.size > 0) {
    const ids = [...visible.keys()];
    const rows = await db
      .select({ d: socialDeliveries, p: socialPosts })
      .from(socialDeliveries)
      .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
      .where(
        and(
          inArray(socialDeliveries.accountId, ids),
          or(
            and(
              eq(socialDeliveries.status, "published"),
              gte(socialDeliveries.publishedAt, earliest),
              lt(socialDeliveries.publishedAt, now),
            ),
            and(
              inArray(socialDeliveries.status, ["failed", "missed"]),
              gte(socialDeliveries.updatedAt, earliest),
              lt(socialDeliveries.updatedAt, now),
            ),
            and(
              ne(socialPosts.status, "draft"),
              ne(socialPosts.status, "waiting_approval"),
              between(
                socialPosts.scheduledAt,
                new Date(now.getTime() - span),
                new Date(latest.getTime() - 1),
              ),
            ),
          ),
        ),
      );
    for (const { d, p } of rows) {
      const account = visible.get(d.accountId)!;
      const base = { channel: account.network as Channel, apps: account.apps };
      if (d.status === "published" && d.publishedAt)
        events.push({ ...base, kind: "published", at: d.publishedAt, key: `d-${d.id}` });
      else if (d.status === "failed" || d.status === "missed")
        events.push({ ...base, kind: "failed", at: d.updatedAt, key: `d-${d.id}` });
      if (
        p.scheduledAt &&
        p.status !== "draft" &&
        p.status !== "waiting_approval" &&
        p.scheduledAt >= new Date(now.getTime() - span) &&
        p.scheduledAt < latest
      )
        events.push({ ...base, kind: "scheduled", at: p.scheduledAt, key: `s-${d.id}` });
    }
  }

  const wanted = options.app ? events.filter((e) => e.apps.includes(options.app!)) : events;
  const figures = (list: Event[], slot: "current" | "previous"): Figures => {
    const out = zero();
    for (const e of list) {
      if (windowOf(e.kind, e.at, now, days) !== slot) continue;
      if (e.kind === "published") out[e.channel === "blog" ? "blogVisible" : "socialPublished"]++;
      else if (e.kind === "failed") out.failed++;
      else out.scheduled++;
    }
    return out;
  };

  const appNames = new Map(
    (await db.select({ slug: apps.slug, name: apps.name }).from(apps)).map((a) => [a.slug, a.name]),
  );
  const appSlugs = [...new Set(wanted.flatMap((e) => e.apps))]
    .filter((a) => !options.app || a === options.app)
    .sort((a, b) => (appNames.get(a) ?? a).localeCompare(appNames.get(b) ?? b));
  const byApp = appSlugs.map((app) => {
    const mine = wanted.filter((e) => e.apps.includes(app));
    return {
      app,
      name: appNames.get(app) ?? app,
      current: figures(mine, "current"),
      previous: figures(mine, "previous"),
    };
  });

  const channels = [...new Set(wanted.map((e) => e.channel))];
  const channelFigures = (list: Event[], slot: "current" | "previous"): ChannelFigures => {
    const out = zeroChannel();
    for (const e of list) if (windowOf(e.kind, e.at, now, days) === slot) out[e.kind]++;
    return out;
  };
  const byNetwork = channels
    .map((channel) => {
      const mine = wanted.filter((e) => e.channel === channel);
      return {
        channel,
        name: channel === "blog" ? "Blog" : NETWORK_NAMES[channel],
        current: channelFigures(mine, "current"),
        previous: channelFigures(mine, "previous"),
      };
    })
    .filter((r) => [r.current, r.previous].some((f) => f.published + f.failed + f.scheduled > 0))
    .sort((a, b) => (a.channel === "blog" ? -1 : b.channel === "blog" ? 1 : a.name.localeCompare(b.name)));

  const { zone } = options;
  const dayList = zone ? daysOf(new Date(now.getTime() - span), now, zone) : [];
  const perDay = (channel: Channel): number[] => {
    const counts = new Map<string, number>();
    for (const e of wanted) {
      if (e.channel !== channel || e.kind !== "published") continue;
      if (windowOf(e.kind, e.at, now, days) !== "current") continue;
      const day = dayIn(e.at, zone!);
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    return dayList.map((day) => counts.get(day) ?? 0);
  };

  const current = figures(wanted, "current");
  const previous = figures(wanted, "previous");
  const total = (f: Figures) => f.blogVisible + f.socialPublished + f.failed + f.scheduled;
  return {
    days,
    app: options.app,
    from: new Date(now.getTime() - span),
    to: now,
    previousFrom: new Date(now.getTime() - 2 * span),
    current,
    previous,
    byApp,
    byNetwork,
    daily: {
      days: dayList,
      series: zone
        ? byNetwork
            .filter((r) => r.current.published > 0)
            .map((r) => ({ key: r.channel, name: r.name, values: perDay(r.channel) }))
        : [],
    },
    hasData: total(current) + total(previous) > 0,
    updatedAt: now,
  };
}
