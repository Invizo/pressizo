import { record } from "@studio/core/activity/record";
import { shortLabel } from "@studio/core/activity/short-label";
import { ideas, posts } from "@studio/core/db/schema";
import { ideaPlainText } from "@studio/core/plan/idea-text";
import { getIdea, IDEA_MESSAGES } from "@studio/core/plan/ideas";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { toLocalInput } from "@studio/core/blog/time";
import { planSlot } from "@studio/core/schedule/plan-slot";
import { dayIn } from "@studio/core/schedule/slots";
import { and, eq, isNotNull } from "drizzle-orm";
import type { Failure } from "../deps";
import { blogNow, createPost, logFields, type BlogActor, type BlogDeps } from "./create";
import type { PostDeps } from "./save";
import { schedulePost } from "./visibility";

export const IDEA_BLOG_MESSAGES = {
  needsApp: "Tag the idea with an app first. A blog post belongs to one app.",
} as const;

/** The post title taken from an idea: its first line without formatting, cut at a word, at most 120 characters. */
export function titleFromIdea(text: string): string {
  const lines = ideaPlainText(text).split("\n");
  const line = (lines.find((l) => l.trim() !== "") ?? "").trim().replace(/^• /, "").replace(/\s+/g, " ");
  if (line.length <= 120) return line;
  const cut = line.slice(0, 120);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 60)).trim();
}

export type IdeaToBlog = { ok: true; id: string; existing: boolean } | Failure;

/**
 * Turns an idea into a hidden blog post in the idea's app and links the idea to it. The post holds the reviewed
 * `draft` when there is one, else a title from the idea and its text as the first draft of the body. A planned day
 * becomes the post date. Asking again opens the same post.
 */
export async function convertIdeaToBlog(
  deps: BlogDeps,
  session: GuardSession,
  actor: BlogActor,
  ideaId: string,
  draft?: { title: string; description: string; body: string },
): Promise<IdeaToBlog> {
  const idea = await getIdea(deps.db, session, ideaId);
  if (!idea) return { ok: false, status: 404, code: "not_found", message: IDEA_MESSAGES.notFound };
  if (idea.postId) {
    const [post] = await deps.db.select({ id: posts.id }).from(posts).where(eq(posts.id, idea.postId));
    if (post) return { ok: true, id: post.id, existing: true };
  }
  if (!idea.appSlug)
    return { ok: false, status: 422, code: "needs_app", message: IDEA_BLOG_MESSAGES.needsApp };
  const created = await createPost(deps, session, actor, {
    app: idea.appSlug,
    title: draft?.title || titleFromIdea(idea.text),
    ...(idea.plannedOn && idea.plannedExact ? { date: idea.plannedOn } : {}),
  });
  if (!created.ok) return created;
  await deps.db
    .update(posts)
    .set({ body: `${(draft?.body ?? idea.text).trim()}\n`, description: draft?.description ?? "" })
    .where(eq(posts.id, created.id));
  await deps.db.update(ideas).set({ postId: created.id, updatedAt: new Date() }).where(eq(ideas.id, ideaId));
  await record(deps.db, {
    ...logFields(actor),
    action: "idea.converted",
    targetType: "idea",
    targetId: ideaId,
    targetLabel: shortLabel(ideaPlainText(idea.text)),
    appSlug: idea.appSlug,
    details: { to: "post", id: created.id },
  });
  return { ok: true, id: created.id, existing: false };
}

export type IdeaBlogScheduled = { ok: true; at: Date; message: string } | Failure;

/**
 * Schedules the post made from an idea for the first of `slots` (the workspace posting times) that no other post of
 * the app holds in the period the idea is planned for. `schedulePost` checks the permission and the post itself.
 * When it fails the post stays hidden, with the date it had.
 */
export async function scheduleIdeaBlog(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  ideaId: string,
  slots: readonly string[],
): Promise<IdeaBlogScheduled> {
  const notFound: Failure = { ok: false, status: 404, code: "not_found", message: IDEA_MESSAGES.notFound };
  const idea = await getIdea(deps.db, session, ideaId);
  if (!idea?.postId) return notFound;
  const [post] = await deps.db.select().from(posts).where(eq(posts.id, idea.postId));
  if (!post) return notFound;
  const held = await deps.db
    .select({ at: posts.scheduledAt })
    .from(posts)
    .where(and(eq(posts.appSlug, post.appSlug), eq(posts.status, "scheduled"), isNotNull(posts.scheduledAt)));
  const at = planSlot({
    now: blogNow(deps),
    plannedOn: idea.plannedOn,
    plannedExact: idea.plannedExact,
    slots,
    zone: deps.timeZone,
    taken: held.map((h) => h.at!),
  });
  if (!at) return { ok: false, status: 409, code: "no_planned_time", message: IDEA_MESSAGES.noPlannedTime };
  const setDate = (date: string) => deps.db.update(posts).set({ date }).where(eq(posts.id, post.id));
  await setDate(dayIn(at, deps.timeZone));
  const result = await schedulePost(deps, session, actor, post.id, toLocalInput(at, deps.timeZone));
  if (result.ok) return { ok: true, at, message: result.message };
  await setDate(post.date);
  return result;
}
