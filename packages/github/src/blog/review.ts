import { and, eq, ne } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { getPost, type PostRow } from "@studio/core/blog/list";
import { getAppName } from "@studio/core/blog/list";
import { members, posts, roles } from "@studio/core/db/schema";
import { notify } from "@studio/core/notifications/notify";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { effectiveScope } from "@studio/core/rbac/scope";
import type { Failure } from "../deps";
import { blogNow, logFields, type BlogActor } from "./create";
import { savePost, type PostDeps } from "./save";

const bad = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

export const REVIEW_NOTE_MAX = 1000;
export const MAIL_SUBJECT_SENT_BACK = "Your blog post needs changes";
export const MAIL_SUBJECT_APPROVED = "Your blog post was approved";
export const mailSubjectReview = (title: string) => `"${title}" is waiting for your review`;

export type ReviewOutcome = { ok: true; emailed?: boolean } | Failure;

const can = (session: GuardSession, permission: string) => effectivePermissions(session).includes(permission);

async function authorOf(deps: PostDeps, post: PostRow) {
  if (!post.authorId) return null;
  const [row] = await deps.db
    .select({ id: members.id, email: members.email, status: members.status })
    .from(members)
    .where(eq(members.id, post.authorId));
  return row && row.status === "active" ? row : null;
}

/** Active members who may make posts visible for this app, other than the sender. */
async function reviewersFor(deps: PostDeps, app: string, exceptId: string) {
  const rows = await deps.db
    .select({
      id: members.id,
      email: members.email,
      scope: members.appScope,
      roleScope: roles.appScope,
      permissions: roles.permissions,
    })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(members.status, "active"), ne(members.id, exceptId)));
  return rows.filter((r) => {
    const scope = effectiveScope(r.scope, r.roleScope);
    return r.permissions.includes("blog.publish") && (scope === null || scope.includes(app));
  });
}

const postLink = (post: PostRow) => `/posts/${post.id}`;
const fullLink = (deps: PostDeps, post: PostRow) =>
  `${deps.github.appUrl.replace(/\/$/, "")}${postLink(post)}`;

async function mailTo(deps: PostDeps, to: string, subject: string, text: string): Promise<boolean> {
  try {
    await deps.github.mailer.send({ to, subject, text });
    return true;
  } catch {
    return false;
  }
}

/**
 * The member asks for a review. The text is checked and committed first (as a hidden draft on the site), so the
 * reviewer reads what is in the repository; then the post waits for someone who may make posts visible.
 */
export async function sendForReview(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
): Promise<ReviewOutcome> {
  if (!can(session, "blog.write")) return bad(403, "forbidden", "You may not change posts.");
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status !== "hidden" && post.status !== "failed") {
    return bad(409, "wrong_status", "Only a hidden post can be sent for review.");
  }
  const saved = await savePost(deps, session, actor, postId);
  if (!saved.ok) return saved;
  await deps.db
    .update(posts)
    .set({ status: "in_review", reviewNote: null, updatedAt: blogNow(deps) })
    .where(eq(posts.id, post.id));
  await record(deps.db, {
    ...logFields(actor),
    action: "post.sent_for_review",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
  });
  const who = actor.name?.trim() || actor.email || "A writer";
  const reviewers = await reviewersFor(deps, post.appSlug, session.member.id);
  for (const r of reviewers) {
    await notify(deps.db, {
      memberId: r.id,
      kind: "post.review_requested",
      message: `${who} sent "${post.title}" for review.`,
      link: postLink(post),
    });
  }
  const text = `${who} sent the blog post "${post.title}" for ${await getAppName(deps.db, post.appSlug)} for review.\n\nIt stays hidden on the site until someone makes it visible. Read it, then approve it or send it back with a note:\n${fullLink(deps, post)}\n`;
  const mails = await Promise.all(
    reviewers.map((r) => mailTo(deps, r.email, mailSubjectReview(post.title), text)),
  );
  return { ok: true, emailed: mails.every(Boolean) };
}

/**
 * Whether the post is no longer the one the reviewer's page showed: `read` is the `updatedAt` of the post that page was
 * made with. Sending for review and taking back both move it; the reviewer's own autosave does not. Without `read`
 * nothing is compared.
 */
export const changedSince = (post: PostRow, read: string | undefined): Failure | null =>
  read === undefined || read === post.updatedAt.toISOString()
    ? null
    : bad(
        409,
        "changed_since",
        "This post was changed after you opened this page, so nothing was done. Reload the page and read it again.",
      );

/** The writer takes a post out of review to change it. It is an ordinary hidden post again, until it is sent anew. */
export async function takeBack(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
): Promise<ReviewOutcome> {
  if (!can(session, "blog.write")) return bad(403, "forbidden", "You may not change posts.");
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  // The status is part of the update: a reviewer may decide at the same moment.
  const taken = await deps.db
    .update(posts)
    .set({ status: "hidden", updatedAt: blogNow(deps) })
    .where(and(eq(posts.id, post.id), eq(posts.status, "in_review")))
    .returning({ id: posts.id });
  if (taken.length === 0) return bad(409, "wrong_status", "This post is not waiting for review.");
  await record(deps.db, {
    ...logFields(actor),
    action: "post.taken_back",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
  });
  return { ok: true };
}

/** A reviewer accepts the post. It stays hidden; the reviewer then makes it visible or schedules it. */
export async function approvePost(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  read?: string,
): Promise<ReviewOutcome> {
  if (!can(session, "blog.publish")) return bad(403, "forbidden", "You may not approve posts.");
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status !== "in_review") return bad(409, "wrong_status", "This post is not waiting for review.");
  const changed = changedSince(post, read);
  if (changed) return changed;
  await deps.db
    .update(posts)
    .set({ status: "hidden", reviewNote: null, updatedAt: blogNow(deps) })
    .where(eq(posts.id, post.id));
  await record(deps.db, {
    ...logFields(actor),
    action: "post.approved",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
  });
  return notifyAuthor(deps, post, actor, {
    kind: "post.approved",
    subject: MAIL_SUBJECT_APPROVED,
    message: `${actor.name?.trim() || actor.email || "A reviewer"} approved "${post.title}".`,
    body: (appName, link) =>
      `${actor.name?.trim() || actor.email || "A reviewer"} approved your post "${post.title}" for ${appName}.\n\nIt is still hidden on the site until it is made visible.\n\nOpen the post: ${link}\n`,
  });
}

/** A reviewer returns the post to hidden with a note the author sees in the editor, by email and in the Studio. */
export async function sendBack(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  noteInput: string,
): Promise<ReviewOutcome> {
  if (!can(session, "blog.publish")) return bad(403, "forbidden", "You may not send posts back.");
  const note = noteInput.trim();
  if (!note) return bad(400, "note_required", "Write what needs to change, so the author knows what to do.");
  if (note.length > REVIEW_NOTE_MAX) {
    return bad(400, "note_too_long", `The note is ${note.length} characters. At most ${REVIEW_NOTE_MAX}.`);
  }
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status !== "in_review") return bad(409, "wrong_status", "This post is not waiting for review.");
  await deps.db
    .update(posts)
    .set({ status: "hidden", reviewNote: note, updatedAt: blogNow(deps) })
    .where(eq(posts.id, post.id));
  await record(deps.db, {
    ...logFields(actor),
    action: "post.sent_back",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { note },
  });
  const by = actor.name?.trim() || actor.email || "A reviewer";
  return notifyAuthor(deps, post, actor, {
    kind: "post.sent_back",
    subject: MAIL_SUBJECT_SENT_BACK,
    message: `${by} sent "${post.title}" back: ${note}`,
    body: (appName, link) =>
      `${by} sent your post "${post.title}" for ${appName} back with this note:\n\n${note}\n\nChange the post and send it for review again: ${link}\n`,
  });
}

async function notifyAuthor(
  deps: PostDeps,
  post: PostRow,
  _actor: BlogActor,
  what: { kind: string; subject: string; message: string; body: (appName: string, link: string) => string },
): Promise<ReviewOutcome> {
  const author = await authorOf(deps, post);
  if (!author) return { ok: true, emailed: false };
  await notify(deps.db, {
    memberId: author.id,
    kind: what.kind,
    message: what.message,
    link: postLink(post),
  });
  const emailed = await mailTo(
    deps,
    author.email,
    what.subject,
    what.body(await getAppName(deps.db, post.appSlug), fullLink(deps, post)),
  );
  return { ok: true, emailed };
}
