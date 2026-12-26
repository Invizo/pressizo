import { apps, posts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { readBackupAlert } from "@studio/core/backup/alerts";
import { formatInZone } from "@studio/core/blog/time";
import { websiteAlerts } from "@studio/core/website/alerts";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { scopeCondition } from "@studio/core/rbac/scope";
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import { NETWORK_NAMES } from "../media-limits";
import { listWaitingApproval } from "../publishing/approval";
import { listCalendar, type CalendarItem } from "../publishing/calendar";
import { nowOf, type PublishDeps } from "../publishing/types";

export type AttentionKind =
  "approval" | "failed" | "backup" | "website_busy" | "website_ends" | "reconnect" | "sent_back" | "due";

export type AttentionItem = {
  kind: AttentionKind;
  /** The post, account or website key the item is about; "backup" for the backups. */
  id: string;
  title: string;
  /** One plain line: who, which network, why. */
  detail: string;
  /** Where the member goes to deal with it. */
  href: string;
  at: Date | null;
};

export type Attention = {
  /** In this order: approvals, failures, backups, websites, reconnects, sent back, due in 24 hours. */
  items: AttentionItem[];
  /** What is scheduled next, so a member with nothing waiting still sees what is coming. Filled only when `items` is empty. */
  next: CalendarItem[];
};

/** How far back a failure stays on the list until someone deals with it. */
export const FAILED_LOOKBACK_DAYS = 90;
const DAY_MS = 86_400_000;
const NEXT_LOOKAHEAD_DAYS = 60;
const NEXT_LIMIT = 3;

const excerpt = (text: string, max = 80) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/**
 * What the member can act on today. Everything comes from the same lists the Queue and Calendar pages use
 * (listWaitingApproval, listCalendar, listAccounts), so scope and permissions are applied once, there.
 */
export async function attentionList(
  deps: PublishDeps,
  session: GuardSession,
  options: { zone: string },
): Promise<Attention> {
  const db = deps.media.db;
  const perms = effectivePermissions(session);
  const now = nowOf(deps);
  const { zone } = options;
  const items: AttentionItem[] = [];
  const when = (d: Date | null) => (d ? `${formatInZone(d, zone)}` : null);

  // Approvals: social posts for approvers, blog posts in review for people who may publish.
  if (perms.includes("social.approve")) {
    for (const w of await listWaitingApproval(deps, session))
      items.push({
        kind: "approval",
        id: w.id,
        title: excerpt(w.mainText),
        detail: `Waiting for your approval, from ${w.authorName || "a teammate"}${w.scheduledAt ? `, planned for ${when(w.scheduledAt)}` : ""}`,
        href: "/queue",
        at: w.scheduledAt,
      });
  }
  if (perms.includes("blog.publish")) {
    const review = await db
      .select({ p: posts, appName: apps.name })
      .from(posts)
      .innerJoin(apps, eq(apps.slug, posts.appSlug))
      .where(
        and(
          isNull(posts.deletedAt),
          eq(apps.blogEnabled, true),
          eq(posts.status, "in_review"),
          scopeCondition(session, posts.appSlug),
        ),
      )
      .orderBy(asc(posts.updatedAt));
    for (const { p, appName } of review)
      items.push({
        kind: "approval",
        id: p.id,
        title: p.title || p.slug,
        detail: `Blog post for ${appName}, waiting for review from ${p.authorName || "a teammate"}`,
        href: `/posts/${p.id}`,
        at: null,
      });
  }

  // Failures: the same statuses the calendar calls failed (blog failed, social failed, partly failed, missed).
  const failedRange = { from: new Date(now.getTime() - FAILED_LOOKBACK_DAYS * DAY_MS), to: now, zone };
  for (const f of await listCalendar(deps, session, { ...failedRange, status: "failed" }))
    items.push({
      kind: "failed",
      id: f.id,
      title: excerpt(f.title),
      detail: `${f.statusLabel}${f.networks.length ? ` on ${f.networks.map((n) => NETWORK_NAMES[n]).join(", ")}` : ""}${f.appNames.length ? ` for ${f.appNames.join(", ")}` : ""}`,
      href: f.href,
      at: f.at,
    });

  // Backups that fail, for the people who can set them right.
  if (perms.includes("workspace.setup")) {
    const alert = await readBackupAlert(db);
    if (alert)
      items.push({
        kind: "backup",
        id: "backup",
        title: "Backups fail",
        detail: `Since ${when(new Date(alert.since))}. ${excerpt(alert.problem, 160)}`,
        href: "/settings/backup/executions",
        at: null,
      });

    const { busy, ending } = await websiteAlerts(db, now);
    const page = { href: "/api-and-mcp/website", at: null };
    for (const k of busy)
      items.push({
        kind: "website_busy",
        id: k.id,
        title: k.name,
        detail: `${k.numbers.refusedLastHour.toLocaleString("en-GB")} requests with this key were refused in the last hour`,
        ...page,
      });
    for (const k of ending)
      items.push({
        kind: "website_ends",
        id: k.id,
        title: k.name,
        detail: `The key of this website works until ${when(k.expiresAt)}. Make a new one before that`,
        ...page,
      });
  }

  // Accounts that need reconnecting (only for members who manage accounts).
  if (perms.includes("social.accounts")) {
    for (const a of await listAccounts(deps.accounts, session.member.appScope))
      if (a.status === "reconnect_needed")
        items.push({
          kind: "reconnect",
          id: a.id,
          title: a.name,
          detail: `${NETWORK_NAMES[a.network]} account needs to be reconnected. Its posts are paused until then`,
          href: "/accounts",
          at: null,
        });
  }

  // Posts sent back to this member.
  const mineSocial = await db
    .select()
    .from(socialPosts)
    .where(
      and(
        eq(socialPosts.status, "draft"),
        isNotNull(socialPosts.reviewNote),
        eq(socialPosts.authorId, session.member.id),
      ),
    )
    .orderBy(desc(socialPosts.updatedAt));
  if (mineSocial.length > 0) {
    const visible = new Set((await listAccounts(deps.accounts, session.member.appScope)).map((a) => a.id));
    const rows = await db
      .select({ postId: socialDeliveries.socialPostId, accountId: socialDeliveries.accountId })
      .from(socialDeliveries)
      .where(
        inArray(
          socialDeliveries.socialPostId,
          mineSocial.map((p) => p.id),
        ),
      );
    for (const p of mineSocial) {
      const accounts = rows.filter((r) => r.postId === p.id).map((r) => r.accountId);
      if (session.member.appScope !== null && accounts.some((a) => !visible.has(a))) continue;
      items.push({
        kind: "sent_back",
        id: p.id,
        title: excerpt(p.mainText),
        detail: `Sent back to you: ${excerpt(p.reviewNote ?? "", 120)}`,
        href: `/compose?post=${p.id}`,
        at: p.updatedAt,
      });
    }
  }
  const mineBlog = await db
    .select()
    .from(posts)
    .where(
      and(
        isNull(posts.deletedAt),
        eq(posts.status, "hidden"),
        isNotNull(posts.reviewNote),
        eq(posts.authorId, session.member.id),
        scopeCondition(session, posts.appSlug),
      ),
    )
    .orderBy(desc(posts.updatedAt));
  for (const p of mineBlog)
    items.push({
      kind: "sent_back",
      id: p.id,
      title: p.title || p.slug,
      detail: `Sent back to you: ${excerpt(p.reviewNote ?? "", 120)}`,
      href: `/posts/${p.id}`,
      at: p.updatedAt,
    });

  // Due in the next 24 hours.
  const due = await listCalendar(deps, session, {
    from: now,
    to: new Date(now.getTime() + DAY_MS),
    zone,
    status: "scheduled",
  });
  for (const d of due)
    items.push({
      kind: "due",
      id: d.id,
      title: excerpt(d.title),
      detail: `Goes out ${when(d.at)}${d.networks.length ? ` on ${d.networks.map((n) => NETWORK_NAMES[n]).join(", ")}` : " on the blog"}${d.appNames.length ? ` for ${d.appNames.join(", ")}` : ""}`,
      href: d.href,
      at: d.at,
    });

  let next: CalendarItem[] = [];
  if (items.length === 0)
    next = (
      await listCalendar(deps, session, {
        from: now,
        to: new Date(now.getTime() + NEXT_LOOKAHEAD_DAYS * DAY_MS),
        zone,
        status: "scheduled",
      })
    )
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, NEXT_LIMIT);
  return { items, next };
}
