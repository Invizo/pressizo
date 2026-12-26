import { and, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client";
import { record } from "../activity/record";
import { lockApp } from "../apps/lock";
import { ideas, posts } from "../db/schema";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import { suggestSlug } from "./check-db";
import { SLUG_PATTERN } from "./checks";
import { getPost, listBlogApps, type PostRow } from "./list";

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
  tags: string[];
};

export type EditorState = { fields: PostFields; body: string; autosavedAt: Date | null; hasDraft: boolean };

export const BODY_MAX = 400_000;
/** Longer values are cut by an autosave; a caller that should hear about it checks these first. */
export const FIELD_LIMITS = {
  title: 300,
  slug: 80,
  description: 1000,
  cover: 300,
  coverAlt: 500,
  seoTitle: 300,
  canonicalUrl: 500,
  tag: 40,
  tags: 20,
};

export const fieldsOfPost = (p: PostRow): PostFields => ({
  title: p.title,
  slug: p.slug,
  description: p.description,
  date: p.date,
  cover: p.cover ?? "",
  coverAlt: p.coverAlt ?? "",
  seoTitle: p.seoTitle ?? "",
  canonicalUrl: p.canonicalUrl ?? "",
  tags: p.tags,
});

/** What the editor opens with: the unsaved autosave when there is one, else the saved post. */
export function editorState(p: PostRow): EditorState {
  const base = fieldsOfPost(p);
  const draft = p.draftFields as Partial<PostFields> | null;
  const hasDraft = p.draftBody !== null || draft !== null;
  return {
    fields: { ...base, ...(draft ? cleanFields(draft, base) : {}) },
    body: p.draftBody ?? p.body,
    autosavedAt: p.autosavedAt,
    hasDraft,
  };
}

const text = (v: unknown, max: number, fallback: string): string =>
  typeof v === "string" ? v.slice(0, max) : fallback;

/** Keeps only known fields of the right type and size; anything else is dropped. */
export function cleanFields(input: Partial<Record<keyof PostFields, unknown>>, base: PostFields): PostFields {
  const tags = Array.isArray(input.tags)
    ? input.tags
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim().slice(0, FIELD_LIMITS.tag))
        .filter(Boolean)
        .slice(0, FIELD_LIMITS.tags)
    : base.tags;
  return {
    title: text(input.title, FIELD_LIMITS.title, base.title),
    slug: text(input.slug, FIELD_LIMITS.slug, base.slug),
    description: text(input.description, FIELD_LIMITS.description, base.description),
    date: text(input.date, 10, base.date),
    cover: text(input.cover, FIELD_LIMITS.cover, base.cover),
    coverAlt: text(input.coverAlt, FIELD_LIMITS.coverAlt, base.coverAlt),
    seoTitle: text(input.seoTitle, FIELD_LIMITS.seoTitle, base.seoTitle),
    canonicalUrl: text(input.canonicalUrl, FIELD_LIMITS.canonicalUrl, base.canonicalUrl),
    tags,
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
  if (input.body.length > BODY_MAX)
    return {
      ok: false,
      status: 413,
      code: "too_long",
      message: "The post is too long to save. Split it into two posts.",
    };
  const given =
    input.fields && typeof input.fields === "object" ? (input.fields as Record<string, unknown>) : {};
  const fields = cleanFields(given, fieldsOfPost(post));
  const app = input.app ?? post.appSlug;
  if (app !== post.appSlug) {
    if (post.fileSha !== null)
      return {
        ok: false,
        status: 409,
        code: "app_fixed",
        message: "This post was saved meanwhile. Reload the page to move it.",
      };
    const open = await listBlogApps(db, session.member.appScope);
    if (!open.some((a) => a.slug === app))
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
