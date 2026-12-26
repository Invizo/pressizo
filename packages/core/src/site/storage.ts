import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { settings } from "../db/schema";
import type { SiteProfile } from "./profile";

/** Where the Studio keeps its posts: in its own database, or as files in a GitHub repository. */
export type PostStorage = "studio" | "github";
export const POST_STORAGE_KEY = "posts.storage";

export const readStorage = (value: unknown): PostStorage | null =>
  value === "studio" || value === "github" ? value : null;

/** What an Owner chose, or null while nobody has. A Studio without a choice works with GitHub, as it did before. */
export async function chosenStorage(db: Pick<Db, "select">): Promise<PostStorage | null> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, POST_STORAGE_KEY));
  return readStorage(row?.value);
}

export const keptInStudio = async (db: Pick<Db, "select">): Promise<boolean> =>
  (await chosenStorage(db)) === "studio";

export async function storeStorage(
  db: Pick<Db, "insert">,
  storage: PostStorage,
  memberId: string | null,
): Promise<void> {
  await db
    .insert(settings)
    .values({ key: POST_STORAGE_KEY, value: storage, updatedBy: memberId })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: storage, updatedBy: memberId, updatedAt: new Date() },
    });
}

/**
 * How posts are written when they stay in the Studio and no site was ever set up. Every field has a name, so a version
 * holds all of a post. There is no site, so there is no address either.
 */
export const STUDIO_SITE: SiteProfile = {
  siteUrl: "",
  siteBranch: "",
  sections: "folders",
  singleName: null,
  postPath: "posts/{app}/{slug}.md",
  imagePath: "images/{app}",
  imageUrl: "/images/{app}",
  postUrl: "/{app}/{slug}/",
  fields: {
    title: "title",
    description: "description",
    date: "date",
    visibility: { field: "draft", visibleWhen: false },
    cover: "cover",
    coverAlt: "coverAlt",
    tags: "tags",
    seoTitle: "seoTitle",
    canonicalUrl: "canonicalUrl",
  },
  description: { required: false, max: null },
  keepUnknown: false,
};
