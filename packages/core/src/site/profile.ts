/**
 * How the connected site keeps its blog. Everything that depends on the site asks this value: where a post file is,
 * how its fields are named, which address a post has. Plain functions without imports, so the browser uses the same.
 */
export type SiteProfile = {
  /** Where the site is, without a slash at the end. May hold a folder: https://example.github.io/notes */
  siteUrl: string;
  /** The branch the site is built from. A commit on another branch never reaches the site. */
  siteBranch: string;
  /** One blog, one section per folder, or the sections an app registry in the repository lists. */
  sections: "single" | "folders" | "registry";
  /** The name of the one blog. Null when there are sections. */
  singleName: string | null;
  /** From the root of the repository, such as src/content/blog/{app}/{slug}.md */
  postPath: string;
  /** The folder of the images, such as public/blog/{app} */
  imagePath: string;
  /** How a post refers to that folder, such as /blog/{app} */
  imageUrl: string;
  /** Where a post is on the site, such as /{app}/blog/{slug}/ */
  postUrl: string;
  /** Names in the frontmatter. A dot is a group: cover.image. Null: the site has no such field. */
  fields: {
    title: string;
    description: string | null;
    date: string;
    visibility: { field: string; visibleWhen: boolean };
    cover: string | null;
    coverAlt: string | null;
    tags: string | null;
    seoTitle: string | null;
    canonicalUrl: string | null;
  };
  description: { required: boolean; max: number | null };
  /** Whether fields and images the Studio does not know stay in a post as they are. */
  keepUnknown: boolean;
  /** Set when posts are kept in the Studio's own database. Never stored with the setup: it follows the choice. */
  inStudio?: true;
};

/** The section every post belongs to when the site has one blog. */
export const SINGLE_APP = "blog";

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}$/;

function assertApp(app: string): void {
  if (!SLUG_PATTERN.test(app)) throw new Error(`Not a valid app name: ${app}`);
}

const fill = (template: string, app: string, slug = ""): string =>
  template.replaceAll("{app}", app).replaceAll("{slug}", slug);

export function postPath(site: Pick<SiteProfile, "postPath">, app: string, slug: string): string {
  assertApp(app);
  if (!SLUG_PATTERN.test(slug)) throw new Error(`Not a valid post name: ${slug}`);
  return fill(site.postPath, app, slug);
}

/** The folder the posts of one section are in. */
export function postFolder(site: Pick<SiteProfile, "postPath">, app: string): string {
  assertApp(app);
  return fill(site.postPath.slice(0, site.postPath.lastIndexOf("/")), app);
}

/** The folder whose folders are the sections; null for a single blog. */
export function sectionsFolder(site: Pick<SiteProfile, "postPath">): string | null {
  const at = site.postPath.indexOf("/{app}");
  return at === -1 ? null : site.postPath.slice(0, at);
}

export function imagePath(site: Pick<SiteProfile, "imagePath">, app: string, file: string): string {
  assertApp(app);
  if (!FILE.test(file) || file.includes("..")) throw new Error(`Not a valid image file name: ${file}`);
  return `${fill(site.imagePath, app)}/${file}`;
}

const NAME = "[a-z0-9][a-z0-9-]{0,62}";
const pattern = (template: string): string =>
  template
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replaceAll("\\{app\\}", NAME)
    .replaceAll("\\{slug\\}", NAME);

/** Whether a file is a post or an image of this site. Nothing else in the repository is written by the Studio. */
export function isSiteFile(site: Pick<SiteProfile, "postPath" | "imagePath">, path: string): boolean {
  if (path.includes("..")) return false;
  if (new RegExp(`^${pattern(site.postPath)}$`).test(path)) return true;
  const slash = path.lastIndexOf("/");
  return (
    slash > 0 &&
    new RegExp(`^${pattern(site.imagePath)}$`).test(path.slice(0, slash)) &&
    FILE.test(path.slice(slash + 1))
  );
}

/** The start of every image address of a section, with the slash. */
export const imageFolderUrl = (site: Pick<SiteProfile, "imageUrl">, app: string): string =>
  `${fill(site.imageUrl, app)}/`;

export const imageUrl = (site: Pick<SiteProfile, "imageUrl">, app: string, file: string): string =>
  `${imageFolderUrl(site, app)}${file}`;

/** The file an image address of this section means; null for any other address. */
export function matchImageUrl(site: Pick<SiteProfile, "imageUrl">, app: string, src: string): string | null {
  const start = imageFolderUrl(site, app);
  if (!src.startsWith(start)) return null;
  const file = src.slice(start.length);
  return FILE.test(file) && !file.includes("..") ? file : null;
}

export const siteHost = (site: Pick<SiteProfile, "siteUrl">): string => new URL(site.siteUrl).host;

export function postUrl(site: Pick<SiteProfile, "siteUrl" | "postUrl">, app: string, slug: string): string {
  return `${site.siteUrl}${fill(site.postUrl, app, slug)}`;
}

const segments = (path: string): string[] => path.split("/").filter(Boolean);

/**
 * Which post, or which section's list of posts (slug null), a page of the site is. With posts right at the root the
 * list of posts cannot be told from the home page, so that one is not matched.
 */
export function matchPostUrl(
  site: Pick<SiteProfile, "siteUrl" | "postUrl">,
  path: string,
): { app: string; slug: string | null } | null {
  if (!site.siteUrl) return null;
  const template = [...segments(new URL(site.siteUrl).pathname), ...segments(site.postUrl)];
  const parts = segments(path);
  const slugAt = template.indexOf("{slug}");
  const isList = parts.length === template.length - 1 && slugAt === template.length - 1;
  if (parts.length !== template.length && !isList) return null;
  if (isList && template.every((t) => t.startsWith("{"))) return null;
  let app = SINGLE_APP;
  let slug: string | null = null;
  for (const [i, part] of parts.entries()) {
    const want = template[i]!;
    if (want === "{app}") app = part;
    else if (want === "{slug}") slug = part;
    else if (want !== part) return null;
  }
  return { app, slug };
}

/** What the pages of the Studio need to know about the site. Holds nothing about the repository's folders. */
export type SiteView = Pick<
  SiteProfile,
  "siteUrl" | "siteBranch" | "imageUrl" | "postUrl" | "description" | "keepUnknown" | "inStudio"
> & {
  /** The search fields that go into the post's file. The others stay in the Studio. */
  sent: { tags: boolean; seoTitle: boolean; canonicalUrl: boolean };
};

export const viewOf = (p: SiteProfile): SiteView => ({
  siteUrl: p.siteUrl,
  siteBranch: p.siteBranch,
  imageUrl: p.imageUrl,
  postUrl: p.postUrl,
  description: p.description,
  keepUnknown: p.keepUnknown,
  ...(p.inStudio ? { inStudio: true as const } : {}),
  sent: {
    tags: p.fields.tags !== null,
    seoTitle: p.fields.seoTitle !== null,
    canonicalUrl: p.fields.canonicalUrl !== null,
  },
});
