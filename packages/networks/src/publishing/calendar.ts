import { dayIn } from "@studio/core/schedule/slots";
import { fromLocalInput, formatInZone } from "@studio/core/blog/time";
import { apps, posts, postSites, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { dateThere, isOnSite, onSiteFor, withSites } from "@studio/core/blog/sites";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { scopeCondition } from "@studio/core/rbac/scope";
import { and, asc, between, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { moveTarget } from "@studio/core/calendar/days";
import { listAccounts } from "../accounts/accounts";
import type { NetworkId } from "../media-limits";
import { PUBLISH_MESSAGES as M } from "./messages";
import { loadVisiblePost } from "./posts";
import { rescheduleSocialPost, type RescheduleResult } from "./queue";
import { failure, type PublishDeps } from "./types";

export const CALENDAR_STATUSES = ["scheduled", "published", "waiting", "failed"] as const;
export type CalendarStatus = (typeof CALENDAR_STATUSES)[number];

export type CalendarItem = {
  kind: "blog" | "social";
  id: string;
  title: string;
  at: Date;
  /** The day in the workspace time zone, yyyy-MM-dd. */
  day: string;
  /** HH:mm in the workspace time zone; null for a blog post that has no time (published, in review). */
  time: string | null;
  status: CalendarStatus;
  /** The post's own status in the Studio's words, for people. */
  statusLabel: string;
  apps: string[];
  appNames: string[];
  /** On how many more websites a blog post is that the member cannot reach. */
  otherSites: number;
  networks: NetworkId[];
  /** The member may move this item (it is scheduled or waiting and they may schedule it). The server checks again on every move. */
  canMove: boolean;
  /** Where the item opens: the blog editor, the result of a social post that was sent, otherwise the queue. */
  href: string;
};

export type CalendarFilters = {
  from: Date;
  to: Date;
  zone: string;
  app?: string | null;
  network?: string | null;
  status?: CalendarStatus | null;
};

const SOCIAL_STATUS: Record<string, { status: CalendarStatus; label: string }> = {
  waiting_approval: { status: "waiting", label: "Waiting for approval" },
  queued: { status: "scheduled", label: "Scheduled" },
  publishing: { status: "scheduled", label: "Sending now" },
  published: { status: "published", label: "Published" },
  partly_failed: { status: "failed", label: "Partly failed" },
  failed: { status: "failed", label: "Failed" },
  missed: { status: "failed", label: "Missed" },
};
const BLOG_STATUS: Record<string, { status: CalendarStatus; label: string }> = {
  scheduled: { status: "scheduled", label: "Scheduled" },
  visible: { status: "published", label: "Published" },
  in_review: { status: "waiting", label: "In review" },
  failed: { status: "failed", label: "Failed to publish" },
};

/**
 * Blog and social posts for a range of days, for the calendar. Limited to the member's apps (a social post
 * that touches an account outside them is left out, as in the queue) and to the kinds they may see: blog posts
 * need "view blog posts", social posts any social permission.
 */
export async function listCalendar(
  deps: PublishDeps,
  session: GuardSession,
  filters: CalendarFilters,
): Promise<CalendarItem[]> {
  const db = deps.media.db;
  const perms = effectivePermissions(session);
  const mayBlog = perms.includes("blog.view");
  const maySocial = ["social.draft", "social.schedule", "social.approve", "social.accounts"].some((p) =>
    perms.includes(p),
  );
  const { from, to, zone } = filters;
  const items: CalendarItem[] = [];
  const names = new Map(
    (await db.select({ slug: apps.slug, name: apps.name }).from(apps)).map((a) => [a.slug, a.name]),
  );
  const nameOf = (slugs: string[]) => slugs.map((s) => names.get(s) ?? s);
  const now = deps.accounts.now ? deps.accounts.now() : new Date();

  if (mayBlog && !filters.network) {
    const firstDay = dayIn(from, zone);
    const lastDay = dayIn(new Date(to.getTime() - 1), zone);
    // Without a time a post stands on its date, which can differ on the website the calendar is filtered to.
    const rows = await db
      .select({
        id: posts.id,
        appSlug: posts.appSlug,
        title: posts.title,
        slug: posts.slug,
        status: posts.status,
        scheduledAt: posts.scheduledAt,
        date: sql<string>`${dateThere}::text`,
      })
      .from(posts)
      .innerJoin(apps, eq(apps.slug, posts.appSlug))
      .leftJoin(postSites, onSiteFor(session, filters.app))
      .where(
        and(
          isNull(posts.deletedAt),
          eq(apps.blogEnabled, true),
          scopeCondition(session, posts.appSlug),
          inArray(posts.status, ["scheduled", "visible", "in_review", "failed"]),
          filters.app ? isOnSite(filters.app) : undefined,
          or(
            and(isNotNull(posts.scheduledAt), between(posts.scheduledAt, from, new Date(to.getTime() - 1))),
            and(isNull(posts.scheduledAt), sql`${dateThere} between ${firstDay}::date and ${lastDay}::date`),
          ),
        ),
      )
      .orderBy(asc(posts.scheduledAt), asc(posts.title));
    for (const p of await withSites(db, session, rows, filters.app)) {
      const s = BLOG_STATUS[p.status]!;
      // A post with a time is placed at it; one without sits on its date (the date its page shows).
      const at = p.scheduledAt ?? fromLocalInput(`${p.date}T00:00`, zone);
      if (!at || at < from || at >= to) continue;
      if (filters.status && filters.status !== s.status) continue;
      items.push({
        kind: "blog",
        id: p.id,
        title: p.title || p.slug,
        at,
        day: dayIn(at, zone),
        time: p.scheduledAt ? formatInZone(at, zone, "HH:mm") : null,
        status: s.status,
        statusLabel: s.label,
        apps: [p.appSlug, ...p.sites.map((site) => site.slug)],
        appNames: [...nameOf([p.appSlug]), ...p.sites.map((site) => site.name)],
        otherSites: p.otherSites,
        networks: [],
        canMove: p.status === "scheduled" && p.scheduledAt! > now && perms.includes("blog.publish"),
        href: `/posts/${p.id}`,
      });
    }
  }

  if (maySocial) {
    const visible = await listAccounts(deps.accounts, session.member.appScope);
    const accountById = new Map(visible.map((a) => [a.id, a]));
    const rows = await db
      .select({ p: socialPosts, d: socialDeliveries })
      .from(socialPosts)
      .innerJoin(socialDeliveries, eq(socialDeliveries.socialPostId, socialPosts.id))
      .where(
        and(
          ne(socialPosts.status, "draft"),
          or(
            and(
              isNotNull(socialPosts.scheduledAt),
              between(socialPosts.scheduledAt, from, new Date(to.getTime() - 1)),
            ),
            and(
              isNull(socialPosts.scheduledAt),
              between(socialPosts.updatedAt, from, new Date(to.getTime() - 1)),
            ),
          ),
        ),
      );
    const byPost = new Map<string, { p: (typeof rows)[number]["p"]; d: (typeof rows)[number]["d"][] }>();
    for (const r of rows) {
      const e = byPost.get(r.p.id) ?? { p: r.p, d: [] };
      e.d.push(r.d);
      byPost.set(r.p.id, e);
    }
    const scoped = session.member.appScope !== null;
    for (const { p, d } of byPost.values()) {
      if (scoped && !d.every((x) => accountById.has(x.accountId))) continue;
      const accounts = d.map((x) => accountById.get(x.accountId)).filter((a) => !!a);
      const postApps = [...new Set(accounts.flatMap((a) => a.apps))];
      const networks = [
        ...new Set(d.map((x) => accountById.get(x.accountId)?.network).filter((n): n is NetworkId => !!n)),
      ];
      if (filters.app && !postApps.includes(filters.app)) continue;
      if (filters.network && !networks.includes(filters.network as NetworkId)) continue;
      const s = SOCIAL_STATUS[p.status];
      if (!s) continue;
      if (filters.status && filters.status !== s.status) continue;
      const sent = d.map((x) => x.publishedAt).filter((t): t is Date => !!t);
      const at =
        s.status === "published" && sent.length > 0
          ? new Date(Math.max(...sent.map((t) => t.getTime())))
          : (p.scheduledAt ?? p.updatedAt);
      if (at < from || at >= to) continue;
      const mine = p.authorId === session.member.id;
      const mayMove =
        p.status === "queued"
          ? perms.includes("social.schedule")
          : p.status === "waiting_approval"
            ? perms.includes("social.schedule") ||
              perms.includes("social.approve") ||
              (perms.includes("social.draft") && mine)
            : false;
      items.push({
        kind: "social",
        id: p.id,
        title: p.mainText,
        at,
        day: dayIn(at, zone),
        time: formatInZone(at, zone, "HH:mm"),
        status: s.status,
        statusLabel: s.label,
        apps: postApps,
        appNames: nameOf(postApps),
        otherSites: 0,
        networks,
        canMove: mayMove && !!p.scheduledAt && p.scheduledAt > now,
        // The queue holds no published post, and its result says where it is and lets a failed one be sent again.
        href:
          (s.status === "published" || s.status === "failed") && perms.includes("social.draft")
            ? `/compose?post=${p.id}`
            : "/queue",
      });
    }
  }
  return items.sort((a, b) => a.at.getTime() - b.at.getTime() || a.title.localeCompare(b.title));
}

/**
 * Moves a scheduled or waiting social post to another day, keeping its time of day (or `time`, "HH:mm").
 * It is the queue's reschedule: the same checks as scheduling, one activity entry, and a published or
 * sending post does not move. The route has already checked the member may open the calendar's social side.
 */
export async function moveSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: { day: string; time?: string | null; zone: string; ip?: string | null },
): Promise<RescheduleResult> {
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post } = found;
  if (post.status === "publishing") return failure(409, "being_sent", M.beingSent);
  if ((post.status !== "queued" && post.status !== "waiting_approval") || !post.scheduledAt)
    return failure(409, "not_movable", M.notMovable);
  const at = moveTarget(post.scheduledAt, options.day, options.zone, options.time);
  if (!at) return failure(400, "bad_time", M.badTime);
  return rescheduleSocialPost(deps, session, id, { at, ip: options.ip });
}
