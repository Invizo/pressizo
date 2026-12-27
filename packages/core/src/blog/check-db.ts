import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { media } from "../db/schema";
import { blogFileName } from "../media/names";
import type { MediaRow } from "../media/service";
import { imageFolderUrl, matchImageUrl, type SiteProfile } from "../site/profile";
import {
  checkFields,
  checkImagesAgainstLibrary,
  extractImages,
  rulesFor,
  SLUG_PATTERN,
  validDay,
  type Problem,
  type SavedPost,
} from "./checks";
import type { PostFields } from "./draft";
import { getAppName } from "./list";
import { suggestSlug, takenSlugs } from "./sites";

/**
 * Library images an app's post refers to, by the address the site gives them (such as `/blog/<app>/<file>`): the app's
 * own files and the shared ones. Missing ones are absent from the map.
 */
export async function resolveBlogImages(
  db: Db,
  site: Pick<SiteProfile, "imageUrl">,
  app: string,
  srcs: string[],
): Promise<Map<string, MediaRow>> {
  const found = new Map<string, MediaRow>();
  for (const src of new Set(srcs)) {
    const file = matchImageUrl(site, app, src);
    if (!file) continue;
    const prefix = /-([0-9a-f]{8})\.[a-z0-9]+$/.exec(file)?.[1];
    if (!prefix) continue;
    const rows = await db
      .select()
      .from(media)
      .where(
        and(
          or(eq(media.appSlug, app), isNull(media.appSlug)),
          isNull(media.deletedAt),
          sql`${media.id}::text like ${`${prefix}%`}`,
        ),
      );
    const row = rows.find((r) => blogFileName(r) === file);
    if (row) found.set(src, row);
  }
  return found;
}

export { suggestSlug };

/** Every check the site would make, plus what only the database knows: a free slug and the library's files. */
export async function checkPost(
  db: Db,
  input: {
    postId: string | null;
    app: string;
    fields: PostFields;
    body: string;
    /** null while the site is not set up: then nothing can be saved, and only what is sure is checked. */
    site: SiteProfile | null;
    /** What GitHub has of this post. */
    saved: SavedPost | null;
    /** The apps the reader may know about; null or absent: all. Problems on other websites come without their name. */
    scope?: readonly string[] | null;
  },
): Promise<{
  problems: Problem[];
  /** The library files a save has to put into the repository, by the address the post uses. */
  images: Map<string, MediaRow>;
}> {
  const { fields, body, app, site } = input;
  const rules = rulesFor(site, input.saved);
  const problems = checkFields(fields, body, rules);
  const free = async (on: string, slug: string) =>
    (await takenSlugs(db, on, slug, input.postId)).has(slug) ? suggestSlug(db, on, slug, input.postId) : null;
  if (SLUG_PATTERN.test(fields.slug)) {
    const suggestion = await free(app, fields.slug);
    if (suggestion)
      problems.push({
        code: "slug_taken",
        field: "slug",
        message: `Another post of this app already uses the address "${fields.slug}". "${suggestion}" is free.`,
        suggestion,
      });
  }
  for (const s of fields.sites) {
    const hidden = input.scope && !input.scope.includes(s.app);
    const on = hidden ? "a website you cannot change" : await getAppName(db, s.app);
    const add = (code: string, field: "slug" | "date", message: string, suggestion?: string) =>
      problems.push({
        code,
        field,
        message,
        ...(hidden ? { app: "" } : { app: s.app, ...(suggestion ? { suggestion } : {}) }),
      });
    if (!SLUG_PATTERN.test(s.slug))
      add(
        s.slug ? "slug_invalid" : "slug_empty",
        "slug",
        s.slug
          ? `The address on ${on} can only use lowercase letters, numbers and hyphens, and must start with a letter or number.`
          : `The address on ${on} is empty. Write one, for example my-first-post.`,
      );
    else {
      const suggestion = await free(s.app, s.slug);
      if (suggestion)
        add(
          "slug_taken",
          "slug",
          hidden
            ? `Another post on ${on} already uses this post's address there.`
            : `Another post on ${on} already uses the address "${s.slug}". "${suggestion}" is free.`,
          suggestion,
        );
    }
    if (!validDay(s.date))
      add("date_invalid", "date", `The date on ${on} is not a real day. Use the form 2027-01-31.`);
  }
  if (!site) return { problems, images: new Map() };
  const saved = new Set(rules.saved.map((i) => i.src));
  const refs = extractImages(fields, body).filter((r) => !saved.has(r.src));
  const images = await resolveBlogImages(
    db,
    site,
    app,
    refs.map((r) => r.src),
  );
  const facts = new Map(
    [...images].map(([src, r]) => [
      src,
      { sizeBytes: r.sizeBytes, description: r.description, mimeType: r.mimeType },
    ]),
  );
  problems.push(...checkImagesAgainstLibrary(imageFolderUrl(site, app), refs, facts));
  return { problems, images };
}
