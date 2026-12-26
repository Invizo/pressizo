import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { media, posts } from "../db/schema";
import { extractImages } from "../blog/checks";
import { blogFileName } from "../media/names";
import { imageUrl, matchImageUrl, SLUG_PATTERN, type SiteProfile } from "../site/profile";

/**
 * The only code that reads posts for websites. Every query names its columns and asks for visible posts of one app, so
 * a draft, a note or a member cannot get into an answer by a mistake further up. ESLint keeps the routes from reading
 * the database themselves.
 */

type Read = Pick<Db, "select">;
type Site = Pick<SiteProfile, "imageUrl"> | null;

const inList = {
  id: posts.id,
  slug: posts.slug,
  title: posts.title,
  description: posts.description,
  date: posts.date,
  updatedAt: posts.updatedAt,
  cover: posts.cover,
  coverAlt: posts.coverAlt,
  tags: posts.tags,
  seoTitle: posts.seoTitle,
  canonicalUrl: posts.canonicalUrl,
} as const;

const visible = (app: string) =>
  and(eq(posts.appSlug, app), eq(posts.status, "visible"), isNull(posts.deletedAt));

export type Place = { date: string; id: string };

/** One more than asked for, so the caller knows whether another page follows. */
export function readVisiblePosts(db: Read, app: string, limit: number, after: Place | null) {
  return db
    .select(inList)
    .from(posts)
    .where(
      and(
        visible(app),
        after
          ? or(lt(posts.date, after.date), and(eq(posts.date, after.date), lt(posts.id, after.id)))
          : undefined,
      ),
    )
    .orderBy(desc(posts.date), desc(posts.id))
    .limit(limit + 1);
}
export type ListedPost = Awaited<ReturnType<typeof readVisiblePosts>>[number];

export async function readVisiblePost(db: Read, app: string, slug: string) {
  if (!SLUG_PATTERN.test(slug)) return null;
  const [row] = await db
    .select({ ...inList, body: posts.body })
    .from(posts)
    .where(and(visible(app), eq(posts.slug, slug)));
  return row ?? null;
}

/** What a browser shows as a picture and never runs. SVG can hold scripts, so it is not among them. */
const PICTURES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const FILE = /^[a-z0-9][a-z0-9-]{0,80}-([0-9a-f]{8})\.(?:jpg|png|webp|gif)$/;

const pictureColumns = {
  id: media.id,
  fileName: media.fileName,
  mimeType: media.mimeType,
  storageKey: media.storageKey,
  sizeBytes: media.sizeBytes,
  width: media.width,
  height: media.height,
} as const;

/** Library pictures by the names they have on a site. The names carry the start of the ID, which the index finds. */
async function picturesNamed(db: Read, app: string, files: readonly string[]) {
  const starts = [...new Set(files.map((f) => FILE.exec(f)?.[1]).filter((s): s is string => !!s))];
  if (starts.length === 0) return new Map<string, never>();
  const rows = await db
    .select(pictureColumns)
    .from(media)
    .where(
      and(
        or(eq(media.appSlug, app), isNull(media.appSlug)),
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
  app: string,
  rows: readonly { cover: string | null; coverAlt: string | null; body?: string }[],
): Promise<Map<string, PostPicture>> {
  if (!site) return new Map();
  const files = new Map<string, string>();
  for (const row of rows)
    for (const { src } of extractImages(
      { cover: row.cover ?? "", coverAlt: row.coverAlt ?? "" },
      row.body ?? "",
    )) {
      const file = matchImageUrl(site, app, src);
      if (file) files.set(src, file);
    }
  const found = await picturesNamed(db, app, [...files.values()]);
  return new Map(
    [...files].flatMap(([src, file]) => {
      const row = found.get(file);
      return row ? [[src, { file, width: row.width, height: row.height }] as const] : [];
    }),
  );
}

export type StoredPicture = { file: string; storageKey: string; mimeType: string; sizeBytes: number };

/** A picture by its name, but only while a visible post of the app shows it. */
export async function readVisiblePicture(
  db: Read,
  site: Site,
  app: string,
  file: string,
): Promise<StoredPicture | null> {
  if (!site || !SLUG_PATTERN.test(app) || !FILE.test(file)) return null;
  const row = (await picturesNamed(db, app, [file])).get(file);
  if (!row) return null;
  const address = imageUrl(site, app, file);
  const [used] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(and(visible(app), or(eq(posts.cover, address), sql`position(${address} in ${posts.body}) > 0`)))
    .limit(1);
  return used ? { file, storageKey: row.storageKey, mimeType: row.mimeType, sizeBytes: row.sizeBytes } : null;
}
