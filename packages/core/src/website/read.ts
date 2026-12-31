import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "../db/client";
import { avatarKey } from "../auth/avatar";
import { apps, media, members, posts, postSites } from "../db/schema";
import { extractImages } from "../blog/checks";
import { dateThere, isOnSite, onSite, slugThere } from "../blog/sites";
import { blogFileName } from "../media/names";
import { imageUrl, matchImageUrl, SLUG_PATTERN, type SiteProfile } from "../site/profile";

/**
 * The only code that reads posts for websites. Every query names its columns and asks for visible posts of one website, so
 * a draft, a note or a member cannot get into an answer by a mistake further up. The author's name, bio and picture go out
 * only where a member switched that on, and the picture only of who wrote a bio for readers. ESLint keeps the routes from
 * reading the database themselves.
 */

type Read = Pick<Db, "select" | "selectDistinct">;
type Site = Pick<SiteProfile, "imageUrl"> | null;

/** The website's own. A post without one there has none, whatever its main website says. */
const categoryThere = sql<
  string | null
>`case when ${postSites.id} is null then ${posts.category} else ${postSites.category} end`;

/** A name that is an email address, as of a member without a name, never leaves. */
const nameIn = (column: AnyPgColumn) =>
  sql`case when ${column} not like '%@%' then nullif(trim(${column}), '') end`;
const active = eq(members.status, "active");
const hasBio = sql`trim(${members.bio}) <> ''`;
const showsAuthors = (app: string) =>
  sql`exists (select 1 from ${apps} where ${apps.slug} = ${app} and ${apps.showAuthors})`;

/**
 * Only when this website may have it. The name is the one of the account now; the copy on the post is for somebody who has
 * left. Goes with a left join of the members on `byAuthor`.
 */
const authorThere = (app: string) => ({
  author: sql<string | null>`case when ${showsAuthors(app)}
    then case when ${active} then ${nameIn(members.name)} else ${nameIn(posts.authorName)} end end`,
  authorBio: sql<string | null>`case when ${showsAuthors(app)} and ${active}
    then nullif(trim(${members.bio}), '') end`,
  /** The storage key, which holds the member's ID. Never part of an answer. */
  authorImage: sql<string | null>`case when ${showsAuthors(app)} and ${active} and ${hasBio}
    then ${members.image} end`,
});
const byAuthor = eq(members.id, posts.authorId);

const inList = {
  id: posts.id,
  /** The main website, whose name the picture addresses in the text hold. Never part of an answer. */
  mainApp: posts.appSlug,
  slug: slugThere,
  title: posts.title,
  description: posts.description,
  date: sql<string>`${dateThere}::text`,
  updatedAt: posts.updatedAt,
  contentUpdatedAt: posts.contentUpdatedAt,
  cover: posts.cover,
  coverAlt: posts.coverAlt,
  category: categoryThere,
  tags: sql<string[]>`case when ${postSites.id} is null then ${posts.tags} else ${postSites.tags} end`,
  seoTitle: posts.seoTitle,
  canonicalUrl: posts.canonicalUrl,
} as const;

/** Goes with a left join on `onSite(app)`. */
const visible = (app: string) => and(isOnSite(app), eq(posts.status, "visible"), isNull(posts.deletedAt));

export type Place = { date: string; id: string };

/** One more than asked for, so the caller knows whether another page follows. */
export function readVisiblePosts(
  db: Read,
  app: string,
  limit: number,
  after: Place | null,
  category: string | null = null,
) {
  return db
    .select({ ...inList, ...authorThere(app) })
    .from(posts)
    .leftJoin(postSites, onSite(app))
    .leftJoin(members, byAuthor)
    .where(
      and(
        visible(app),
        category === null ? undefined : eq(categoryThere, category),
        after ? sql`(${dateThere}, ${posts.id}) < (${after.date}::date, ${after.id}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(dateThere), desc(posts.id))
    .limit(limit + 1);
}
export type ListedPost = Awaited<ReturnType<typeof readVisiblePosts>>[number];

/**
 * The categories visible posts have, by name. Counted from the posts and not read from the list on Integrations, which
 * can name something that is not published yet.
 */
export function readVisibleCategories(db: Read, app: string): Promise<{ name: string; posts: number }[]> {
  return db
    .select({ name: sql<string>`${categoryThere}`, posts: sql<number>`count(*)::int` })
    .from(posts)
    .leftJoin(postSites, onSite(app))
    .where(and(visible(app), isNotNull(categoryThere)))
    .groupBy(categoryThere)
    .orderBy(asc(sql`lower(${categoryThere})`), asc(categoryThere));
}

export async function readVisiblePost(db: Read, app: string, slug: string) {
  if (!SLUG_PATTERN.test(slug)) return null;
  const [row] = await db
    .select({
      ...inList,
      ...authorThere(app),
      body: posts.body,
      schemaMarkup: posts.schemaMarkup,
      showContents: posts.showContents,
    })
    .from(posts)
    .leftJoin(postSites, onSite(app))
    .leftJoin(members, byAuthor)
    .where(and(visible(app), eq(slugThere, slug)))
    .orderBy(sql`${posts.appSlug} = ${app} desc`)
    .limit(1);
  return row ?? null;
}

/** What a browser shows as a picture and never runs. SVG can hold scripts, so it is not among them. */
const PICTURES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const FILE = /^[a-z0-9][a-z0-9-]{0,80}-([0-9a-f]{8})\.(?:jpg|png|webp|gif)$/;

const pictureColumns = {
  id: media.id,
  fileName: media.fileName,
  mimeType: media.mimeType,
  appSlug: media.appSlug,
  storageKey: media.storageKey,
  sizeBytes: media.sizeBytes,
  width: media.width,
  height: media.height,
} as const;

/** Library pictures by the names they have on a site. The names carry the start of the ID, which the index finds. */
async function picturesNamed(db: Read, apps: readonly string[], files: readonly string[]) {
  const starts = [...new Set(files.map((f) => FILE.exec(f)?.[1]).filter((s): s is string => !!s))];
  if (starts.length === 0) return new Map<string, never>();
  const rows = await db
    .select(pictureColumns)
    .from(media)
    .where(
      and(
        or(inArray(media.appSlug, [...apps]), isNull(media.appSlug)),
        isNull(media.deletedAt),
        inArray(media.mimeType, PICTURES),
        or(
          ...starts.map(
            (s) =>
              sql`${media.id} between ${`${s}-0000-0000-0000-000000000000`}::uuid and ${`${s}-ffff-ffff-ffff-ffffffffffff`}::uuid`,
          ),
        ),
      ),
    );
  return new Map(rows.map((r) => [blogFileName(r), r]));
}

export type PostPicture = { file: string; width: number | null; height: number | null };

/** The library pictures that posts name, by the address the posts use. Others are absent. */
export async function picturesOf(
  db: Read,
  site: Site,
  rows: readonly { mainApp: string; cover: string | null; coverAlt: string | null; body?: string }[],
): Promise<Map<string, PostPicture>> {
  if (!site) return new Map();
  const files = new Map<string, { app: string; file: string }>();
  for (const row of rows)
    for (const { src } of extractImages(
      { cover: row.cover ?? "", coverAlt: row.coverAlt ?? "" },
      row.body ?? "",
    )) {
      const file = matchImageUrl(site, row.mainApp, src);
      if (file) files.set(src, { app: row.mainApp, file });
    }
  const named = [...files.values()];
  const found = await picturesNamed(
    db,
    named.map((n) => n.app),
    named.map((n) => n.file),
  );
  return new Map(
    [...files].flatMap(([src, { app, file }]) => {
      const row = found.get(file);
      return row && (row.appSlug === null || row.appSlug === app)
        ? [[src, { file, width: row.width, height: row.height }] as const]
        : [];
    }),
  );
}

export type StoredPicture = {
  file: string;
  storageKey: string;
  mimeType: string;
  /** Null for the picture of an author, whose size is not kept. */
  sizeBytes: number | null;
};

/** A picture by its name, but only while a visible post of the app shows it. */
export async function readVisiblePicture(
  db: Read,
  site: Site,
  app: string,
  file: string,
): Promise<StoredPicture | null> {
  if (!site || !SLUG_PATTERN.test(app) || !FILE.test(file)) return null;
  const mains = (
    await db
      .selectDistinct({ app: posts.appSlug })
      .from(posts)
      .leftJoin(postSites, onSite(app))
      .where(visible(app))
  ).map((r) => r.app);
  if (mains.length === 0) return null;
  const row = (await picturesNamed(db, mains, [file])).get(file);
  if (!row) return null;
  // A picture has another address in the text of each main website.
  const shownBy = mains
    .filter((main) => row.appSlug === null || row.appSlug === main)
    .map((main) => {
      const address = imageUrl(site, main, file);
      return and(
        eq(posts.appSlug, main),
        or(eq(posts.cover, address), sql`position(${address} in ${posts.body}) > 0`),
      );
    });
  const [used] = await db
    .select({ id: posts.id })
    .from(posts)
    .leftJoin(postSites, onSite(app))
    .where(and(visible(app), or(...shownBy)))
    .limit(1);
  return used ? { file, storageKey: row.storageKey, mimeType: row.mimeType, sizeBytes: row.sizeBytes } : null;
}

const AUTHOR_FILE = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.webp$/;

/** The picture of a member by its own name, but only while a visible post of the app is by them and may say so. */
export async function readAuthorPicture(db: Read, app: string, file: string): Promise<StoredPicture | null> {
  const name = AUTHOR_FILE.exec(file)?.[1];
  if (!name || !SLUG_PATTERN.test(app)) return null;
  const [row] = await db
    .selectDistinct({ id: members.id })
    .from(posts)
    .leftJoin(postSites, onSite(app))
    .innerJoin(members, byAuthor)
    .where(
      and(
        visible(app),
        isNotNull(authorThere(app).author),
        active,
        hasBio,
        eq(members.image, sql`'avatars/' || ${members.id}::text || '/' || ${file}::text`),
      ),
    )
    .limit(1);
  return row ? { file, storageKey: avatarKey(row.id, name), mimeType: "image/webp", sizeBytes: null } : null;
}
