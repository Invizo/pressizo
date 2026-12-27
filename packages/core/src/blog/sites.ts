import { and, eq, inArray, isNotNull, isNull, like, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { apps, posts, postSites } from "../db/schema";
import { FIELD_LIMITS } from "./limits";
import { inAppScope, type GuardSession } from "../rbac/authorize";

/** Another website a post is on, beside its main one, and what differs there. */
export type PostSite = { app: string; slug: string; category: string; tags: string[]; date: string };

type Read = Pick<Db, "select">;

const MOST = 100;

const bySlug = (a: PostSite, b: PostSite) => (a.app < b.app ? -1 : a.app > b.app ? 1 : 0);

/** A post's row for a website that is not its main one, for a left join. Without it the post's own columns count. */
export const onSite = (app: string): SQL =>
  and(eq(postSites.postId, posts.id), eq(postSites.appSlug, app), ne(posts.appSlug, app))!;

/** Goes with a left join on `onSite(app)`: the posts of this website, as their main one or another. */
export const isOnSite = (app: string): SQL => or(eq(posts.appSlug, app), isNotNull(postSites.id))!;

export const slugThere = sql<string>`coalesce(${postSites.slug}, ${posts.slug})`;
export const dateThere = sql<string>`coalesce(${postSites.date}, ${posts.date})`;

/**
 * The same join for a list a member reads. It finds nothing for a website out of their reach, or the filter would tell
 * which of their posts are on it.
 */
export const onSiteFor = (session: GuardSession, app: string | null | undefined): SQL =>
  app && inAppScope(session, app) ? onSite(app) : sql`false`;

/** The other websites of these posts, by post, in the order of their short names. A post without any is not in the answer. */
export async function sitesOfPosts(db: Read, postIds: readonly string[]): Promise<Map<string, PostSite[]>> {
  const found = new Map<string, PostSite[]>();
  if (postIds.length === 0) return found;
  const rows = await db
    .select()
    .from(postSites)
    .where(inArray(postSites.postId, [...postIds]));
  for (const r of rows) {
    const site = { app: r.appSlug, slug: r.slug, category: r.category ?? "", tags: r.tags, date: r.date };
    found.set(r.postId, [...(found.get(r.postId) ?? []), site].sort(bySlug));
  }
  return found;
}

export const sitesOf = async (db: Read, postId: string): Promise<PostSite[]> =>
  (await sitesOfPosts(db, [postId])).get(postId) ?? [];

export const cleanTags = (input: readonly unknown[]): string[] =>
  input
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim().slice(0, FIELD_LIMITS.tag))
    .filter(Boolean)
    .slice(0, FIELD_LIMITS.tags);

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** Keeps what has the right type and size, one entry per website. Anything else is dropped. */
export function cleanSites(input: unknown, base: PostSite[]): PostSite[] {
  if (!Array.isArray(input)) return base;
  const found = new Map<string, PostSite>();
  for (const given of input.slice(0, MOST) as unknown[]) {
    if (!given || typeof given !== "object") continue;
    const g = given as Record<string, unknown>;
    if (typeof g.app !== "string" || !g.app) continue;
    found.set(g.app, {
      app: g.app,
      slug: text(g.slug, FIELD_LIMITS.slug),
      category: text(g.category, FIELD_LIMITS.tag).trim(),
      tags: cleanTags(Array.isArray(g.tags) ? g.tags : []),
      date: text(g.date, 10),
    });
  }
  return [...found.values()].sort(bySlug);
}

const sameSite = (a: PostSite, b: PostSite) =>
  a.app === b.app &&
  a.slug === b.slug &&
  a.category === b.category &&
  a.date === b.date &&
  a.tags.join("\n") === b.tags.join("\n");

export const sameSites = (a: readonly PostSite[], b: readonly PostSite[]): boolean =>
  a.length === b.length && a.every((s, i) => sameSite(s, b[i]!));

/** Addresses that posts have on a website, whether it is their main one or another. */
export async function takenSlugs(
  db: Read,
  app: string,
  startsWith: string,
  exceptPostId: string | null,
): Promise<Set<string>> {
  const main = await db
    .select({ id: posts.id, slug: posts.slug })
    .from(posts)
    .where(and(eq(posts.appSlug, app), isNull(posts.deletedAt), like(posts.slug, `${startsWith}%`)));
  const other = await db
    .select({ id: posts.id, slug: postSites.slug })
    .from(postSites)
    .innerJoin(posts, eq(posts.id, postSites.postId))
    .where(and(eq(postSites.appSlug, app), isNull(posts.deletedAt), like(postSites.slug, `${startsWith}%`)));
  return new Set([...main, ...other].filter((r) => r.id !== exceptPostId).map((r) => r.slug));
}

/** The first address of the website that is free, starting from `wanted` (then wanted-2, wanted-3). */
export async function suggestSlug(
  db: Read,
  app: string,
  wanted: string,
  exceptPostId: string | null,
): Promise<string> {
  const base = (wanted || "post").slice(0, 60);
  const taken = await takenSlugs(db, app, base, exceptPostId);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Makes the stored websites of a post equal to `sites`. The caller holds the apps (lockApp) and has a transaction. */
export async function writeSites(
  tx: Pick<Db, "insert" | "delete">,
  postId: string,
  sites: readonly PostSite[],
  now: Date,
): Promise<void> {
  const apps = sites.map((s) => s.app);
  await tx
    .delete(postSites)
    .where(
      and(eq(postSites.postId, postId), apps.length > 0 ? notInArray(postSites.appSlug, apps) : undefined),
    );
  for (const s of sites) {
    const values = { slug: s.slug, category: s.category || null, tags: s.tags, date: s.date, updatedAt: now };
    await tx
      .insert(postSites)
      .values({ postId, appSlug: s.app, ...values })
      .onConflictDoUpdate({ target: [postSites.postId, postSites.appSlug], set: values });
  }
}

/** Those of the websites that the member cannot reach. */
export const outOfReach = (session: GuardSession, sites: readonly PostSite[]): PostSite[] => {
  const scope = session.member.appScope;
  return scope === null ? [] : sites.filter((s) => !scope.includes(s.app));
};

/** What a member may see: the websites they can reach, and how many more there are. */
export function sitesFor(session: GuardSession, sites: readonly PostSite[]) {
  const hidden = outOfReach(session, sites);
  return { sites: sites.filter((s) => !hidden.includes(s)), others: hidden.length };
}

/** What a list says about the other websites of a post. */
export type ListedSites = {
  /** Those the member can reach, by name; the one the list is filtered to stands first. */
  sites: { slug: string; name: string }[];
  /** How many more there are. */
  otherSites: number;
};

export async function withSites<T extends { id: string }>(
  db: Read,
  session: GuardSession,
  rows: readonly T[],
  filteredTo?: string | null,
): Promise<(T & ListedSites)[]> {
  const found = await sitesOfPosts(
    db,
    rows.map((r) => r.id),
  );
  const slugs = [...new Set([...found.values()].flat().map((s) => s.app))];
  const names = new Map(
    slugs.length === 0
      ? []
      : (
          await db.select({ slug: apps.slug, name: apps.name }).from(apps).where(inArray(apps.slug, slugs))
        ).map((a) => [a.slug, a.name]),
  );
  return rows.map((r) => {
    const { sites, others } = sitesFor(session, found.get(r.id) ?? []);
    return {
      ...r,
      sites: sites
        .map((s) => ({ slug: s.app, name: names.get(s.app) ?? s.app }))
        .sort(
          (a, b) =>
            Number(b.slug === filteredTo) - Number(a.slug === filteredTo) || a.name.localeCompare(b.name),
        ),
      otherSites: others,
    };
  });
}

/** Refusal for a change that reaches live websites when one of them is not the member's. */
export const NEEDS_ALL_SITES = {
  ok: false,
  status: 403,
  code: "forbidden",
  message:
    "This post is also on a website you cannot change. Ask someone who can change all of its websites.",
} as const;
