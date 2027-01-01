import {
  members,
  metricSnapshots,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { clicksOf } from "@studio/core/links/short-links";
import { hasThumb, mediaByIds, mediaInScope } from "@studio/core/media/service";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import { mayViewAnalytics } from "../analytics/access";
import { readMetrics, type StoredMetrics } from "../analytics/metric-names";
import type { NetworkId } from "../media-limits";
import type { Variants } from "./compose";
import type { DeliveryRow, SocialPostRow } from "./posts";
import { mayManage } from "./queue";
import { SOCIAL_TABS, TAB_STATUSES, usualOrder, type SocialSort, type SocialTab } from "./tabs";
import type { PublishDeps } from "./types";

export type SocialListFilters = {
  app?: string | null;
  network?: NetworkId | null;
  author?: string | null;
  search?: string | null;
};

/** What this member may do with a post from the list. The route of each action checks it again. */
export type SocialAction = "delete" | "reschedule" | "publish" | "edit" | "retry";

export type SocialListItem = {
  id: string;
  /** The main text, or the first version of a network when there is none. */
  text: string;
  status: SocialPostRow["status"];
  authorName: string;
  /** When it went out, else when it is due. Null for a draft and for a waiting post without a time. */
  at: Date | null;
  updatedAt: Date;
  /** The first file that can be shown small and that the member may see. */
  pictureId: string | null;
  deliveries: {
    accountId: string;
    network: NetworkId;
    name: string;
    status: DeliveryRow["status"];
    /** The post on the network. */
    url: string | null;
    error: string | null;
  }[];
  /** Reactions on all accounts from the latest readings; null without a reading or without "view analytics". */
  reactions: number | null;
  /** Clicks on its short links; null when it has none. */
  clicks: number | null;
  can: SocialAction[];
};

export type SocialPage = {
  items: SocialListItem[];
  /** How many posts the chosen tab holds under these filters. */
  total: number;
  /** The same for each tab, whichever is open. */
  counts: Record<SocialTab, number>;
};

const WINDOW_RANK = { "1h": 1, "24h": 2, "7d": 3 } as const;
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Older posts may have no name stored; those take it from the member. */
const authorName = sql<string>`coalesce(nullif(${socialPosts.authorName}, ''), nullif(${members.name}, ''), ${members.email}, '')`;

/**
 * The posts this member may open. The same rule as `loadVisiblePost`: a member limited to some apps sees a post only
 * when every account on it is one of theirs, and a post without accounts only when they wrote it.
 */
async function conditions(
  deps: PublishDeps,
  session: GuardSession,
  filters: SocialListFilters,
): Promise<SQL | undefined> {
  const db = deps.media.db;
  const accounts = await listAccounts(deps.accounts, session.member.appScope);
  const sentTo = (condition?: SQL) =>
    db
      .select({ one: sql`1` })
      .from(socialDeliveries)
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
      .where(and(eq(socialDeliveries.socialPostId, socialPosts.id), condition));
  const parts: (SQL | undefined)[] = [];

  if (session.member.appScope !== null) {
    const theirs = accounts.map((a) => a.id);
    parts.push(
      notExists(sentTo(theirs.length > 0 ? notInArray(socialDeliveries.accountId, theirs) : undefined)),
      or(exists(sentTo()), eq(socialPosts.authorId, session.member.id)),
    );
  }
  if (filters.app) {
    const { app } = filters;
    const ofApp = accounts.filter((a) => a.apps.includes(app)).map((a) => a.id);
    // A draft without an account belongs to no app. Every choice of app shows it, or nobody would find it again.
    parts.push(
      or(
        notExists(sentTo()),
        ofApp.length > 0 ? exists(sentTo(inArray(socialDeliveries.accountId, ofApp))) : undefined,
      ),
    );
  }
  if (filters.network) parts.push(exists(sentTo(eq(socialAccounts.network, filters.network))));
  if (filters.author) parts.push(eq(authorName, filters.author));
  const q = filters.search?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    parts.push(
      or(
        ilike(socialPosts.mainText, like),
        ilike(socialPosts.link, like),
        sql`jsonb_path_query_array(${socialPosts.variants}, '$.*.text')::text ilike ${like}`,
      ),
    );
  }
  return and(...parts);
}

const SORT_BY: Record<SocialSort, SQL> = {
  date: sql`coalesce(
    case when ${socialPosts.status} = 'published' then (
      select max(${socialDeliveries.publishedAt}) from ${socialDeliveries}
      where ${socialDeliveries.socialPostId} = ${socialPosts.id}
    ) end, ${socialPosts.scheduledAt}, ${socialPosts.updatedAt})`,
  updated: sql`${socialPosts.updatedAt}`,
};

function actionsFor(
  session: GuardSession,
  post: SocialPostRow,
  deliveries: readonly { status: DeliveryRow["status"] }[],
): SocialAction[] {
  const schedules = effectivePermissions(session).includes("social.schedule");
  switch (post.status) {
    case "draft":
      return ["delete"];
    case "waiting_approval":
      return mayManage(session, post) ? ["reschedule", "edit"] : [];
    case "queued":
    case "missed":
      if (schedules) return ["reschedule", "publish", "edit"];
      return mayManage(session, post) ? ["edit"] : [];
    case "failed":
    case "partly_failed":
      return schedules && deliveries.some((d) => d.status === "failed") ? ["retry"] : [];
    default:
      return [];
  }
}

/** Reactions per delivery, each from its latest reading (7 days, else 24 hours, else 1 hour). */
async function reactionsOf(
  deps: PublishDeps,
  deliveries: readonly { id: string; network: NetworkId }[],
): Promise<Map<string, number>> {
  if (deliveries.length === 0) return new Map();
  const networkOf = new Map(deliveries.map((d) => [d.id, d.network]));
  const readings = await deps.media.db
    .select()
    .from(metricSnapshots)
    .where(inArray(metricSnapshots.deliveryId, [...networkOf.keys()]));
  const found = new Map<string, number>();
  for (const r of readings.sort((a, b) => WINDOW_RANK[a.window] - WINDOW_RANK[b.window])) {
    const { engagement } = readMetrics(networkOf.get(r.deliveryId)!, r.metrics as StoredMetrics);
    if (engagement !== null) found.set(r.deliveryId, engagement);
  }
  return found;
}

const sumOf = (ids: readonly string[], numbers: ReadonlyMap<string, number>): number | null => {
  const known = ids.flatMap((id) => numbers.get(id) ?? []);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
};

/** One page of the social posts a member may open, in every state, with what happened on each account. */
export async function listSocialPage(
  deps: PublishDeps,
  session: GuardSession,
  options: SocialListFilters & {
    tab?: SocialTab | null;
    sort?: SocialSort;
    dir?: "asc" | "desc";
    limit?: number;
    offset?: number;
  } = {},
): Promise<SocialPage> {
  const db = deps.media.db;
  const where = await conditions(deps, session, options);
  const tab = options.tab ?? null;
  const usual = usualOrder(tab);
  const by = SORT_BY[options.sort ?? usual.sort];
  const direction = (options.dir ?? usual.dir) === "asc" ? asc : desc;

  const [rows, perStatus] = await Promise.all([
    db
      .select({ post: socialPosts, authorName })
      .from(socialPosts)
      .leftJoin(members, eq(members.id, socialPosts.authorId))
      .where(and(where, tab ? inArray(socialPosts.status, [...TAB_STATUSES[tab]]) : undefined))
      .orderBy(direction(by), asc(socialPosts.id))
      .limit(options.limit ?? 30)
      .offset(options.offset ?? 0),
    db
      .select({ status: socialPosts.status, n: sql<number>`count(*)::int` })
      .from(socialPosts)
      .leftJoin(members, eq(members.id, socialPosts.authorId))
      .where(where)
      .groupBy(socialPosts.status),
  ]);
  const inStatus = new Map(perStatus.map((r) => [r.status, r.n]));
  const counts = Object.fromEntries(
    SOCIAL_TABS.map((t) => [t, TAB_STATUSES[t].reduce((n, s) => n + (inStatus.get(s) ?? 0), 0)]),
  ) as Record<SocialTab, number>;
  const total = tab ? counts[tab] : SOCIAL_TABS.reduce((n, t) => n + counts[t], 0);
  if (rows.length === 0) return { items: [], total, counts };

  const postIds = rows.map((r) => r.post.id);
  const [deliveries, files] = await Promise.all([
    db
      .select({
        id: socialDeliveries.id,
        postId: socialDeliveries.socialPostId,
        accountId: socialDeliveries.accountId,
        network: socialAccounts.network,
        name: socialAccounts.name,
        status: socialDeliveries.status,
        url: socialDeliveries.remoteUrl,
        error: socialDeliveries.lastError,
        publishedAt: socialDeliveries.publishedAt,
      })
      .from(socialDeliveries)
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
      .where(inArray(socialDeliveries.socialPostId, postIds))
      .orderBy(asc(socialAccounts.network), asc(socialAccounts.name)),
    mediaByIds(db, [...new Set(rows.flatMap((r) => r.post.mediaIds))]),
  ]);
  const out = deliveries.filter((d) => d.status === "published");
  const [clicks, reactions] = await Promise.all([
    clicksOf(
      db,
      out.map((d) => d.id),
    ),
    mayViewAnalytics(session) ? reactionsOf(deps, out) : new Map<string, number>(),
  ]);
  // The pictures are served to members who may see the blog's files (GET /api/media/:id/file).
  const pictures = effectivePermissions(session).includes("blog.view") ? files : [];
  const small = new Set(pictures.filter((f) => hasThumb(f) && mediaInScope(session, f)).map((f) => f.id));

  return {
    total,
    counts,
    items: rows.map(({ post, authorName }) => {
      const own = deliveries.filter((d) => d.postId === post.id);
      const ids = own.map((d) => d.id);
      const sent = own.flatMap((d) => d.publishedAt ?? []).map((d) => d.getTime());
      const versions = Object.values(post.variants as Variants);
      return {
        id: post.id,
        text: post.mainText.trim() || versions.find((v) => v?.text)?.text || "",
        status: post.status,
        authorName,
        at: post.status === "published" && sent.length > 0 ? new Date(Math.max(...sent)) : post.scheduledAt,
        updatedAt: post.updatedAt,
        pictureId: post.mediaIds.find((id) => small.has(id)) ?? null,
        deliveries: own.map(({ accountId, network, name, status, url, error }) => ({
          accountId,
          network,
          name,
          status,
          url,
          error,
        })),
        reactions: sumOf(ids, reactions),
        clicks: sumOf(ids, clicks),
        can: actionsFor(session, post, own),
      };
    }),
  };
}

/** The names to offer in the author filter, for the posts this member may open. */
export async function listSocialAuthors(deps: PublishDeps, session: GuardSession): Promise<string[]> {
  const rows = await deps.media.db
    .selectDistinct({ name: authorName })
    .from(socialPosts)
    .leftJoin(members, eq(members.id, socialPosts.authorId))
    .where(await conditions(deps, session, {}));
  return rows
    .map((r) => r.name)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}
