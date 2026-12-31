import { blogImageProblems } from "../media/blog-rules";
import { SLUG_PATTERN, type SiteProfile } from "../site/profile";
import type { PostFields } from "./draft";
import { readSchemaMarkup } from "./schema-markup";
import type { PostSite } from "./sites";

export { SLUG_PATTERN };

export type ProblemField =
  "title" | "slug" | "description" | "date" | "cover" | "coverAlt" | "body" | "canonicalUrl" | "schemaMarkup";

export type Problem = {
  code: string;
  field: ProblemField;
  message: string;
  /** The image address the problem is about, when it is about one. */
  src?: string;
  /** The other website the problem is about. Absent: the post itself or its main website. Empty: one the reader may not know. */
  app?: string;
  /** A fix the editor can offer, such as a free slug. */
  suggestion?: string;
};

export type ImageRef = { src: string; alt: string; kind: "cover" | "body" };

/** Every image the site would check: the cover and each `![alt](address)` in the text (the site's own pattern). */
export function extractImages(fields: Pick<PostFields, "cover" | "coverAlt">, body: string): ImageRef[] {
  const out: ImageRef[] = [];
  if (fields.cover.trim()) out.push({ src: fields.cover.trim(), alt: fields.coverAlt, kind: "cover" });
  for (const m of body.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g))
    out.push({ src: m[2]!, alt: m[1]!, kind: "body" });
  return out;
}

/** What the site asks of a post. */
export type PostRules = Pick<SiteProfile, "description" | "keepUnknown"> & {
  /** Whether the site has a field for a cover image. */
  cover: boolean;
  /** Images the saved version of the post already has. They are not ours to check or to upload again. */
  saved: ImageRef[];
};

/** The part of a post row that says what is on GitHub. */
export type SavedPost = {
  fileSha: string | null;
  cover: string | null;
  coverAlt: string | null;
  body: string;
};

export function rulesFor(
  site: Pick<SiteProfile, "description" | "keepUnknown" | "fields"> | null,
  post: SavedPost | null,
): PostRules {
  if (!site)
    return { description: { required: false, max: null }, cover: true, keepUnknown: false, saved: [] };
  const known = site.keepUnknown && post !== null && post.fileSha !== null;
  return {
    description: site.description,
    cover: site.fields.cover !== null,
    keepUnknown: site.keepUnknown,
    saved: known ? extractImages({ cover: post.cover ?? "", coverAlt: post.coverAlt ?? "" }, post.body) : [],
  };
}

export const imageName = (src: string): string => src.split("/").pop() || src;

export function validDay(day: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return (
    d.getUTCFullYear() === Number(m[1]) &&
    d.getUTCMonth() === Number(m[2]) - 1 &&
    d.getUTCDate() === Number(m[3])
  );
}

/**
 * The checks that need nothing but the text: title, slug shape, description, date and alt text.
 * These run in the browser as the member types; the server runs them again before anything is committed.
 */
export function checkFields(fields: PostFields, body: string, rules: PostRules): Problem[] {
  const problems: Problem[] = [];
  if (!fields.title.trim()) {
    problems.push({ code: "title_empty", field: "title", message: "The title is empty. Write a title." });
  } else if (/[\r\n]/.test(fields.title)) {
    problems.push({ code: "title_lines", field: "title", message: "The title must be on one line." });
  }
  if (!fields.slug.trim()) {
    problems.push({
      code: "slug_empty",
      field: "slug",
      message: "The permalink is empty. Write one, for example my-first-post.",
    });
  } else if (!SLUG_PATTERN.test(fields.slug)) {
    problems.push({
      code: "slug_invalid",
      field: "slug",
      message:
        "The permalink can only use lowercase letters, numbers and hyphens, and must start with a letter or number.",
    });
  }
  const description = fields.description.trim();
  const { required, max } = rules.description;
  if (!description) {
    if (required)
      problems.push({
        code: "description_empty",
        field: "description",
        message: `The description is empty. Write one or two sentences${max === null ? "" : `, ${max} characters at most`}.`,
      });
  } else if (max !== null && description.length > max) {
    problems.push({
      code: "description_long",
      field: "description",
      message: `The description is ${description.length} characters. The site allows at most ${max}. Cut ${description.length - max}.`,
    });
  } else if (!rules.keepUnknown && /[\r\n]/.test(description)) {
    problems.push({
      code: "description_lines",
      field: "description",
      message: "The description must be on one line.",
    });
  }
  if (!validDay(fields.date)) {
    problems.push({
      code: "date_invalid",
      field: "date",
      message: "The date is not a real day. Use the form 2027-01-31.",
    });
  }
  if (!rules.cover && fields.cover.trim())
    problems.push({
      code: "cover_no_field",
      field: "cover",
      message:
        "Your site has no field for a cover image. Remove the cover, or name the field in the site setup.",
    });
  const canonical = fields.canonicalUrl.trim();
  if (canonical && !/^https?:\/\/[^\s/]+\.[^\s/]+(\/\S*)?$/i.test(canonical)) {
    problems.push({
      code: "canonical_invalid",
      field: "canonicalUrl",
      message: "The canonical address must be a full web address starting with https://.",
    });
  }
  const schema = readSchemaMarkup(fields.schemaMarkup);
  if (!schema.ok) problems.push({ code: "schema_invalid", field: "schemaMarkup", message: schema.message });
  const saved = new Set(rules.saved.map((i) => i.src));
  const savedAsIs = new Set(rules.saved.map((i) => `${i.src}\n${i.alt}`));
  for (const img of extractImages(fields, body)) {
    const where = img.kind === "cover" ? "cover" : "body";
    if (!img.alt.trim() && !savedAsIs.has(`${img.src}\n${img.alt}`)) {
      problems.push({
        code: "alt_missing",
        field: img.kind === "cover" ? "coverAlt" : where,
        src: img.src,
        message:
          img.kind === "cover"
            ? `The cover image ${imageName(img.src)} has no description. Fill in what the cover shows.`
            : `The image ${imageName(img.src)} in the text has no description. Write what it shows between the brackets: ![what it shows](${img.src}).`,
      });
    }
    if (!img.src.startsWith("/") && !saved.has(img.src)) {
      problems.push({
        code: "image_external",
        field: where,
        src: img.src,
        message: `The image ${img.src} is linked from elsewhere. Upload it to the file library and insert it from there.`,
      });
    }
  }
  return problems;
}

/**
 * The same for the other websites a post is on: the shape of its address and its date there. `nameOf` gives null for a
 * website the reader may not know, and its problem then does not say which one it is.
 */
export function checkSites(sites: PostSite[], nameOf: (app: string) => string | null): Problem[] {
  return sites.flatMap((s) => {
    const name = nameOf(s.app);
    const on = name ?? OUT_OF_REACH;
    const app = name === null ? "" : s.app;
    const problems: Problem[] = [];
    if (!s.slug)
      problems.push({
        code: "slug_empty",
        field: "slug",
        app,
        message: `The permalink on ${on} is empty. Write one, for example my-first-post.`,
      });
    else if (!SLUG_PATTERN.test(s.slug))
      problems.push({
        code: "slug_invalid",
        field: "slug",
        app,
        message: `The permalink on ${on} can only use lowercase letters, numbers and hyphens, and must start with a letter or number.`,
      });
    if (!validDay(s.date))
      problems.push({
        code: "date_invalid",
        field: "date",
        app,
        message: `The date on ${on} is not a real day. Use the form 2027-01-31.`,
      });
    return problems;
  });
}

/** What a website is called for someone who may not know which one it is. */
export const OUT_OF_REACH = "a website you cannot change";

export type LibraryFacts = { sizeBytes: number; description: string; mimeType: string };

/**
 * Checks of each image against what the library knows. `folder` is where the images of the post's app start, such as
 * `/blog/gridora/`. `found` maps an address to its file, or null when it is not there.
 */
export function checkImagesAgainstLibrary(
  folder: string,
  images: ImageRef[],
  found: Map<string, LibraryFacts | null | undefined>,
): Problem[] {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  for (const img of images) {
    if (!img.src.startsWith("/") || seen.has(img.src)) continue;
    seen.add(img.src);
    const field: ProblemField = img.kind === "cover" ? "cover" : "body";
    const file = found.get(img.src);
    if (!file) {
      problems.push({
        code: "image_not_in_library",
        field,
        src: img.src,
        message: img.src.startsWith(folder)
          ? `The image ${imageName(img.src)} is not in the file library. Upload it and insert it from there.`
          : `The image ${img.src} does not point into ${folder}. Upload it to the file library and insert it from there.`,
      });
      continue;
    }
    for (const p of blogImageProblems(file)) {
      problems.push({
        code: `image_${p.code}`,
        field,
        src: img.src,
        message: `The image ${imageName(img.src)}: ${p.message}`,
      });
    }
  }
  return problems;
}

/** Problems on screen: the local ones now, plus the ones only the server can know, each shown once. */
export function mergeProblems(local: Problem[], server: Problem[]): Problem[] {
  const key = (p: Problem) => `${p.code}|${p.app ?? ""}|${p.src ?? ""}`;
  const seen = new Set(local.map(key));
  return [...local, ...server.filter((p) => !seen.has(key(p)))];
}
