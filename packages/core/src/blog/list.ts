import { and, asc, desc, eq, ilike, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { apps, posts } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { scopeCondition } from "../rbac/scope";
import { sitesOf, type PostSite } from "./sites";

export const POST_STATUSES = ["hidden", "in_review", "scheduled", "visible", "failed"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const POST_SORTS = ["title", "date", "updated"] as const;
export type PostSort = (typeof POST_SORTS)[number];
export type SortDirection = "asc" | "desc";

export type PostFilters = {
  app?: string | null;
  status?: PostStatus | null;
  author?: string | null;
  search?: string | null;
  /** Last change first when left out. */
  sort?: PostSort;
  dir?: SortDirection;
  limit?: number;
  offset?: number;
};

export type PostListItem = {
  id: string;
  appSlug: string;
  appName: string;
  slug: string;
  title: string;
  status: PostStatus;
  authorName: string;
  date: string;
  createdAt: Date;
  updatedAt: Date;
  scheduledAt: Date | null;
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Leaves out the posts "Write a post" opened and nobody has typed in: they hold nothing yet. */
export const hasBegun = or(isNotNull(posts.autosavedAt), isNotNull(posts.fileSha), ne(posts.title, ""))!;

/** Posts of apps whose blog is on, limited to the member's apps. Deleted and untouched posts never appear. */
function baseWhere(session: GuardSession, filters: PostFilters): SQL {
  const parts: (SQL | undefined)[] = [
    isNull(posts.deletedAt),
    hasBegun,
    eq(apps.blogEnabled, true),
    scopeCondition(session, posts.appSlug),
  ];
  if (filters.app) parts.push(eq(posts.appSlug, filters.app));
  if (filters.status) parts.push(eq(posts.status, filters.status));
  if (filters.author) parts.push(eq(posts.authorName, filters.author));
  const q = filters.search?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    parts.push(or(ilike(posts.title, like), ilike(posts.slug, like)));
  }
  return and(...parts)!;
}

const LISTED = {
  id: posts.id,
  appSlug: posts.appSlug,
  appName: apps.name,
  slug: posts.slug,
  title: posts.title,
  status: posts.status,
  authorName: posts.authorName,
  date: posts.date,
  createdAt: posts.createdAt,
  updatedAt: posts.updatedAt,
  scheduledAt: posts.scheduledAt,
};

/** "date" is the day a post goes out: the scheduled moment when it has one, else the date in the post. */
const SORT_BY: Record<PostSort, SQL> = {
  title: sql`lower(${posts.title})`,
  date: sql`coalesce(case when ${posts.status} = 'scheduled' then ${posts.scheduledAt} end, ${posts.date}::timestamptz)`,
  updated: sql`${posts.updatedAt}`,
};

export async function listPosts(
  db: Db,
  session: GuardSession,
  filters: PostFilters,
): Promise<{ items: PostListItem[]; total: number }> {
  const where = baseWhere(session, filters);
  const by = SORT_BY[filters.sort ?? "updated"];
  const rows = await db
    .select(LISTED)
    .from(posts)
    .innerJoin(apps, eq(apps.slug, posts.appSlug))
    .where(where)
    .orderBy(filters.dir === "asc" ? asc(by) : desc(by), asc(posts.slug), asc(posts.id))
    .limit(filters.limit ?? 50)
    .offset(filters.offset ?? 0);
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(posts)
    .innerJoin(apps, eq(apps.slug, posts.appSlug))
    .where(where);
  return { items: rows, total: count?.n ?? 0 };
}

/**
 * The posts that follow one the caller has already seen, newest first by creation. A post added or edited meanwhile
 * moves nothing, unlike with an offset. Times are compared in whole milliseconds, because that is all a caller sees.
 */
export async function listPostsAfter(
  db: Db,
  session: GuardSession,
  filters: Omit<PostFilters, "limit" | "offset">,
  after: { createdAt: string; id: string } | null,
  limit: number,
): Promise<PostListItem[]> {
  const created = sql`date_trunc('milliseconds', ${posts.createdAt})`;
  return db
    .select(LISTED)
    .from(posts)
    .innerJoin(apps, eq(apps.slug, posts.appSlug))
    .where(
      and(
        baseWhere(session, filters),
        after
          ? sql`(${created}, ${posts.id}) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(sql`${created} desc`, desc(posts.id))
    .limit(limit);
}

/** The author names to offer in the filter, for the posts this member can see. */
export async function listPostAuthors(db: Db, session: GuardSession): Promise<string[]> {
  const rows = await db
    .selectDistinct({ name: posts.authorName })
    .from(posts)
    .innerJoin(apps, eq(apps.slug, posts.appSlug))
    .where(baseWhere(session, {}))
    .orderBy(asc(posts.authorName));
  return rows.map((r) => r.name).filter((n) => n.trim() !== "");
}

/** A post with the other websites it is on. */
export type PostRow = typeof posts.$inferSelect & { sites: PostSite[] };

/** One post by id. null when it does not exist, was deleted or belongs to an app outside the member's scope (404 either way). */
export async function getPost(db: Db, session: GuardSession, id: string): Promise<PostRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(posts)
    .where(and(eq(posts.id, id), isNull(posts.deletedAt)));
  if (!row) return null;
  const scope = session.member.appScope;
  if (scope !== null && !scope.includes(row.appSlug)) return null;
  return { ...row, sites: await sitesOf(db, row.id) };
}

/** Apps still on the site with the blog switched on, limited to the member's apps. */
export async function listBlogApps(
  db: Db,
  scope: readonly string[] | null,
): Promise<{ slug: string; name: string }[]> {
  const rows = await db
    .select({ slug: apps.slug, name: apps.name })
    .from(apps)
    .where(and(eq(apps.inSite, true), eq(apps.blogEnabled, true)))
    .orderBy(asc(apps.name));
  return scope ? rows.filter((a) => scope.includes(a.slug)) : rows;
}

export async function getAppName(db: Db, slug: string): Promise<string> {
  const [row] = await db.select({ name: apps.name }).from(apps).where(eq(apps.slug, slug));
  return row?.name ?? slug;
}

/** One post by id with no scope check: for the worker and tests, never for a request from a member. */
export async function postById(db: Db, id: string): Promise<PostRow | null> {
  const [row] = await db.select().from(posts).where(eq(posts.id, id));
  return row ? { ...row, sites: await sitesOf(db, row.id) } : null;
}
