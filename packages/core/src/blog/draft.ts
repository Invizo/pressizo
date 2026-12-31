import { and, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client";
import { record } from "../activity/record";
import { lockApp } from "../apps/lock";
import { ideas, posts } from "../db/schema";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import { getSiteProfile } from "../site/store";
import { SLUG_PATTERN } from "./checks";
import { FIELD_LIMITS } from "./limits";
import { getPost, listBlogApps, type PostRow } from "./list";
import { cleanSites, cleanTags, suggestSlug, type PostSite } from "./sites";

/** Everything the editor holds for one post. The site reads six of these; the rest stay in the Studio. */
export type PostFields = {
  title: string;
  slug: string;
  description: string;
  date: string;
  cover: string;
  coverAlt: string;
  seoTitle: string;
  canonicalUrl: string;
  /** What the SEO checks look for. It stays in the Studio. */
  focusKeyword: string;
  /** JSON-LD as the writer pasted it (blog/schema-markup.ts). Websites get it through the API, not in the post's file. */
  schemaMarkup: string;
  /** Whether the text for websites starts with a list of its H2 headings. Not in the post's file either. */
  showContents: boolean;
  tags: string[];
  /** The main website's category. */
  category: string;
  /** The other websites the post is on. */
  sites: PostSite[];
};

export type EditorState = { fields: PostFields; body: string; autosavedAt: Date | null; hasDraft: boolean };

export const BODY_MAX = 400_000;
/** Characters of a request with such a text: line breaks and quotation marks count twice in JSON, and the fields come on top. */
export const BODY_REQUEST_MAX = BODY_MAX * 2 + 100_000;
export { FIELD_LIMITS };

export const fieldsOfPost = (p: PostRow): PostFields => ({
  title: p.title,
  slug: p.slug,
  description: p.description,
  date: p.date,
  cover: p.cover ?? "",
  coverAlt: p.coverAlt ?? "",
  seoTitle: p.seoTitle ?? "",
  canonicalUrl: p.canonicalUrl ?? "",
  focusKeyword: p.focusKeyword ?? "",
  schemaMarkup: p.schemaMarkup ?? "",
  showContents: p.showContents,
  tags: p.tags,
  category: p.category ?? "",
  sites: p.sites,
});

/** What the editor opens with: the unsaved autosave when there is one, else the saved post. */
export function editorState(p: PostRow): EditorState {
  const base = fieldsOfPost(p);
  const draft = p.draftFields as Partial<PostFields> | null;
  const hasDraft = p.draftBody !== null || draft !== null;
  const fields = draft ? cleanFields(draft, base) : base;
  return {
    // The main website may have changed after the draft was written.
    fields: { ...fields, sites: fields.sites.filter((s) => s.app !== p.appSlug) },
    body: p.draftBody ?? p.body,
    autosavedAt: p.autosavedAt,
    hasDraft,
  };
}

const text = (v: unknown, max: number, fallback: string): string =>
  typeof v === "string" ? v.slice(0, max) : fallback;

/** Keeps only known fields of the right type and size; anything else is dropped. */
export function cleanFields(input: Partial<Record<keyof PostFields, unknown>>, base: PostFields): PostFields {
  return {
    title: text(input.title, FIELD_LIMITS.title, base.title),
    slug: text(input.slug, FIELD_LIMITS.slug, base.slug),
    description: text(input.description, FIELD_LIMITS.description, base.description),
    date: text(input.date, 10, base.date),
    cover: text(input.cover, FIELD_LIMITS.cover, base.cover),
    coverAlt: text(input.coverAlt, FIELD_LIMITS.coverAlt, base.coverAlt),
    seoTitle: text(input.seoTitle, FIELD_LIMITS.seoTitle, base.seoTitle),
    canonicalUrl: text(input.canonicalUrl, FIELD_LIMITS.canonicalUrl, base.canonicalUrl),
    focusKeyword: text(input.focusKeyword, FIELD_LIMITS.focusKeyword, base.focusKeyword),
    schemaMarkup: text(input.schemaMarkup, FIELD_LIMITS.schemaMarkup, base.schemaMarkup),
    showContents: typeof input.showContents === "boolean" ? input.showContents : base.showContents,
    tags: Array.isArray(input.tags) ? cleanTags(input.tags) : base.tags,
    category: text(input.category, FIELD_LIMITS.tag, base.category).trim(),
    sites: cleanSites(input.sites, base.sites),
  };
}

export type DraftResult =
  { ok: true; autosavedAt: Date } | { ok: false; status: number; code: string; message: string };

/**
 * A post that waits for review is closed to members who may not publish, so the text that is approved is the text that
 * was read. They take it back first (takeBack in the GitHub package).
 */
export const lockedForReview = (session: GuardSession, status: PostRow["status"]): boolean =>
  status === "in_review" && !effectivePermissions(session).includes("blog.publish");

export const LOCKED_FOR_REVIEW = {
  ok: false,
  status: 409,
  code: "in_review",
  message: "This post is waiting for review, so it cannot be changed. Take it back on its page to edit it.",
} as const;

export const TOO_LONG = {
  ok: false,
  status: 413,
  code: "too_long",
  message: "The post is too long to save. Split it into two posts.",
} as const;

/**
 * The other websites a draft may name. A member changes those they can write for; the rest stay as they are, so a draft
 * that leaves one out does not take the post off it. While posts are in a repository, no website is added; one the saved
 * post is still on can be put back.
 */
async function allowedSites(
  db: Db,
  mine: readonly { slug: string }[],
  before: PostSite[],
  saved: readonly PostSite[],
  given: unknown,
  main: string,
): Promise<PostSite[]> {
  if (!Array.isArray(given)) return before.filter((s) => s.app !== main);
  const open = new Set(mine.map((a) => a.slug));
  const inStudio = (await getSiteProfile(db))?.inStudio === true;
  const chosen = cleanSites(given, []).filter(
    (s) => open.has(s.app) && (inStudio || [...before, ...saved].some((b) => b.app === s.app)),
  );
  return cleanSites([...before.filter((s) => !open.has(s.app)), ...chosen], []).filter((s) => s.app !== main);
}

/**
 * Autosave: stores the editor text and fields in the Studio. Nothing is committed to GitHub. A post that was never
 * on GitHub has no saved version beside its draft, so its title, address and app follow what the editor sends.
 */
export async function saveDraft(
  db: Db,
  session: GuardSession,
  postId: string,
  input: { body: unknown; fields: unknown; app?: string; ip?: string | null },
  now: Date = new Date(),
): Promise<DraftResult> {
  const post = await getPost(db, session, postId);
  if (!post) return { ok: false, status: 404, code: "not_found", message: "That was not found." };
  if (lockedForReview(session, post.status)) return LOCKED_FOR_REVIEW;
  if (typeof input.body !== "string")
    return { ok: false, status: 400, code: "bad_request", message: "The text is missing." };
  if (input.body.length > BODY_MAX) return TOO_LONG;
  const given =
    input.fields && typeof input.fields === "object" ? (input.fields as Record<string, unknown>) : {};
  const fields = cleanFields(given, fieldsOfPost(post));
  const app = input.app ?? post.appSlug;
  const mine = await listBlogApps(db, session.member.appScope);
  fields.sites = await allowedSites(db, mine, editorState(post).fields.sites, post.sites, given.sites, app);
  if (app !== post.appSlug) {
    if (post.fileSha !== null)
      return {
        ok: false,
        status: 409,
        code: "app_fixed",
        message: "This post was saved meanwhile. Reload the page to move it.",
      };
    if (!mine.some((a) => a.slug === app))
      return { ok: false, status: 404, code: "not_found", message: "That app was not found." };
  }
  const draft = { draftBody: input.body, draftFields: fields, autosavedAt: now };
  // Asked again as it is written: the post may have been sent for review since it was read above.
  const open = lockedForReview(session, "in_review")
    ? and(eq(posts.id, post.id), ne(posts.status, "in_review"))
    : eq(posts.id, post.id);
  if (post.fileSha !== null) {
    const written = await db.update(posts).set(draft).where(open).returning({ id: posts.id });
    return written.length > 0 ? { ok: true, autosavedAt: now } : LOCKED_FOR_REVIEW;
  }
  const title = fields.title.trim();
  const wanted = SLUG_PATTERN.test(fields.slug) ? fields.slug : post.slug;
  const slug = await suggestSlug(db, app, wanted, post.id);
  const refused = await db.transaction(async (tx) => {
    if (app !== post.appSlug && !(await lockApp(tx, app)))
      return { ok: false, status: 404, code: "not_found", message: "That app was not found." } as const;
    const written = await tx
      .update(posts)
      .set({ ...draft, appSlug: app, title, slug })
      .where(open)
      .returning({ id: posts.id });
    if (written.length === 0) return LOCKED_FOR_REVIEW;
    if (app !== post.appSlug) await tx.update(ideas).set({ appSlug: app }).where(eq(ideas.postId, post.id));
    return null;
  });
  if (refused) return refused;
  if (post.autosavedAt === null && post.title === "") {
    await record(db, {
      memberId: session.member.id,
      actorEmail: session.member.email,
      actorName: session.member.name,
      ip: input.ip ?? null,
      action: "post.created",
      targetType: "post",
      targetId: post.id,
      targetLabel: title || null,
      appSlug: app,
    });
  }
  return { ok: true, autosavedAt: now };
}
