import { and, desc, eq, isNull, lte } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { currentRequestId } from "@studio/core/logging/context";
import { fromLocalInput, formatInZone } from "@studio/core/blog/time";
import { getPost, postById, type PostRow } from "@studio/core/blog/list";
import { NEEDS_ALL_SITES, outOfReach } from "@studio/core/blog/sites";
import { goesLive, leavesSite, visibilityLine } from "@studio/core/blog/site";
import { activityLog, members, posts } from "@studio/core/db/schema";
import { notify } from "@studio/core/notifications/notify";
import { isTooLate } from "@studio/core/schedule/missed";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { getConnection } from "../connection";
import type { SiteProfile } from "@studio/core/site/profile";
import { getSiteProfile } from "@studio/core/site/store";
import type { Failure } from "../deps";
import { blogNow, logFields, type BlogActor } from "./create";
import { changedSince } from "./review";
import { savePost, type PostDeps } from "./save";

const bad = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

export const SYSTEM_CO_AUTHOR = { name: "Pressizo", email: "studio@users.noreply.invalid" };

export type VisibilityOutcome = { ok: true; message: string } | (Failure & { problems?: unknown });

const needsPublish = (session: GuardSession) => effectivePermissions(session).includes("blog.publish");
const FORBIDDEN = "You may not change which posts are visible.";

/** The site and the branch the Studio saves to, for what the member is told about a change. */
async function placeOf(deps: PostDeps) {
  const [site, connection] = await Promise.all([getSiteProfile(deps.db), getConnection(deps.db)]);
  return { site, branch: connection?.branch ?? null };
}
/** `draft: false` in the site's own words. A post that got this far was saved, so there is a site. */
const fileSays = (site: SiteProfile | null, visible: boolean) => (site ? visibilityLine(site, visible) : "");

function failed(result: Failure & { problems?: unknown }): VisibilityOutcome {
  return {
    ok: false,
    status: result.status,
    code: result.code,
    message: result.message,
    problems: result.problems,
  };
}

/** Commits `draft: false` for the post, with the editor's current text, and marks it visible. */
export async function makeVisible(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  read?: string,
): Promise<VisibilityOutcome> {
  if (!needsPublish(session)) return bad(403, "forbidden", FORBIDDEN);
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status === "visible") return bad(409, "wrong_status", "This post is already published.");
  const changed = changedSince(post, read);
  if (changed) return changed;
  const result = await savePost(deps, session, actor, postId, {
    statusForFile: "visible",
    also: { status: "visible", scheduledAt: null, reviewNote: null },
  });
  if (!result.ok) return failed(result);
  await record(deps.db, {
    ...logFields(actor),
    action: "post.made_visible",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { commit: result.commitSha },
  });
  const { site, branch } = await placeOf(deps);
  const live = goesLive(site, branch);
  // The person who pressed the button sees the result on the page.
  if (post.authorId && post.authorId !== session.member.id)
    await notify(deps.db, {
      memberId: post.authorId,
      kind: "post.published",
      message: `${actor.name?.trim() || actor.email || "A member"} published "${post.title}". ${live}`,
      link: `/posts/${post.id}`,
    });
  return { ok: true, message: `Published. ${live}` };
}

/** Commits `draft: true` again for a visible post and marks it hidden. */
export async function makeHidden(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
): Promise<VisibilityOutcome> {
  if (!needsPublish(session)) return bad(403, "forbidden", FORBIDDEN);
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status !== "visible")
    return bad(409, "wrong_status", "Only a published post can be switched to draft.");
  const result = await savePost(deps, session, actor, postId, {
    statusForFile: "hidden",
    also: { status: "hidden" },
  });
  if (!result.ok) return failed(result);
  await record(deps.db, {
    ...logFields(actor),
    action: "post.made_hidden",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { commit: result.commitSha },
  });
  const { site, branch } = await placeOf(deps);
  return {
    ok: true,
    message: site?.inStudio
      ? "Switched to draft."
      : `Switched to draft. The file now says ${fileSays(site, false)}. ${leavesSite(site, branch)}`,
  };
}

/**
 * Chooses the moment a hidden post becomes visible, written in the workspace time zone. The text is checked and
 * committed now (still as a draft); the worker only flips `draft` at the time.
 */
export async function schedulePost(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  local: string,
  read?: string,
): Promise<VisibilityOutcome> {
  if (!needsPublish(session)) return bad(403, "forbidden", FORBIDDEN);
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status === "visible") return bad(409, "wrong_status", "This post is already published.");
  const changed = changedSince(post, read);
  if (changed) return changed;
  const when = fromLocalInput(local, deps.timeZone);
  if (!when) {
    return bad(400, "bad_time", `That is not a real time in ${deps.timeZone}. Choose a date and a time.`);
  }
  if (when.getTime() <= blogNow(deps).getTime()) {
    return bad(
      400,
      "in_the_past",
      `${formatInZone(when, deps.timeZone)} has already passed in ${deps.timeZone}. Choose a later time.`,
    );
  }
  const result = await savePost(deps, session, actor, postId, {
    statusForFile: "hidden",
    also: { status: "scheduled", scheduledAt: when, reviewNote: null, requestId: currentRequestId() },
  });
  if (!result.ok) return failed(result);
  await record(deps.db, {
    ...logFields(actor),
    action: "post.scheduled",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { at: when.toISOString(), zone: deps.timeZone },
  });
  const { site, branch } = await placeOf(deps);
  return {
    ok: true,
    message: `Scheduled for ${formatInZone(when, deps.timeZone)} (${deps.timeZone}). ${site?.inStudio ? "The Studio makes it visible at that time." : `At that time the Studio commits ${fileSays(site, true)}.`} ${goesLive(site, branch)}`,
  };
}

/** Takes a scheduled post back to hidden. Nothing was committed for the schedule, so there is nothing to undo on GitHub. */
export async function cancelSchedule(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
): Promise<VisibilityOutcome> {
  if (!needsPublish(session)) return bad(403, "forbidden", FORBIDDEN);
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status !== "scheduled") return bad(409, "wrong_status", "This post is not scheduled.");
  if (outOfReach(session, post.sites).length > 0) return NEEDS_ALL_SITES;
  await deps.db
    .update(posts)
    .set({ status: "hidden", scheduledAt: null, updatedAt: blogNow(deps) })
    .where(eq(posts.id, post.id));
  await record(deps.db, {
    ...logFields(actor),
    action: "post.schedule_cancelled",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
  });
  return { ok: true, message: "The schedule was cancelled. The post is a draft." };
}

// Worker side

/** Scheduled posts whose time has come. The worker sweeps this every minute. */
export async function listDuePosts(
  db: PostDeps["db"],
  now: Date,
): Promise<{ id: string; scheduledAt: Date }[]> {
  const rows = await db
    .select({ id: posts.id, scheduledAt: posts.scheduledAt })
    .from(posts)
    .where(and(eq(posts.status, "scheduled"), isNull(posts.deletedAt), lte(posts.scheduledAt, now)));
  return rows.flatMap((r) => (r.scheduledAt ? [{ id: r.id, scheduledAt: r.scheduledAt }] : []));
}

/** Who scheduled the post (from the activity log), so the commit and the failure notice name them. */
async function schedulerOf(deps: PostDeps, post: PostRow) {
  const [entry] = await deps.db
    .select({ memberId: activityLog.memberId })
    .from(activityLog)
    .where(and(eq(activityLog.action, "post.scheduled"), eq(activityLog.targetId, post.id)))
    .orderBy(desc(activityLog.id))
    .limit(1);
  const id = entry?.memberId ?? post.authorId;
  if (!id) return null;
  const [m] = await deps.db
    .select({ id: members.id, email: members.email, name: members.name })
    .from(members)
    .where(eq(members.id, id));
  return m ?? null;
}

export const BLOG_MISSED_REASON =
  "Missed: the Studio was not publishing for more than 6 hours after the scheduled time. Choose a new time.";

export type PublishDueResult =
  { done: "published" | "skipped" } | { done: "failed"; reason: string } | { done: "retry"; reason: string };

/** A failure that a later attempt cannot fix (the post no longer passes its checks), so no retry is worth waiting for. */
const permanent = (status: number) => status === 422 || status === 404 || status === 403 || status === 400;

/**
 * Publishes one scheduled post: commits `draft: false` from the saved text (never the editor's unsaved
 * autosave). On a failure it records the reason; after the last attempt (or a failure that cannot be fixed by
 * waiting) the post shows "Failed to publish" and the author and the member who scheduled it are told.
 */
export async function publishDuePost(
  deps: PostDeps,
  postId: string,
  options: {
    finalAttempt: boolean;
    /** True when an earlier attempt of this publish already ran, so lateness is not judged again. */ retried?: boolean;
  },
): Promise<PublishDueResult> {
  const now = blogNow(deps);
  const post = await postById(deps.db, postId);
  if (
    !post ||
    post.deletedAt !== null ||
    post.status !== "scheduled" ||
    !post.scheduledAt ||
    post.scheduledAt.getTime() > now.getTime()
  ) {
    return { done: "skipped" };
  }
  const scheduler = await schedulerOf(deps, post);
  if (!options.retried && isTooLate(post.scheduledAt, now)) {
    // Down for more than 6 hours: do not publish stale news. The post shows as failed with a "Missed" reason.
    const reason = BLOG_MISSED_REASON;
    await deps.db
      .update(posts)
      .set({ status: "failed", lastError: reason, updatedAt: now })
      .where(eq(posts.id, post.id));
    await record(deps.db, {
      memberId: null,
      action: "post.publish_failed",
      targetType: "post",
      targetId: post.id,
      targetLabel: post.title,
      appSlug: post.appSlug,
      details: { reason, missed: true },
    });
    for (const id of new Set([scheduler?.id, post.authorId].filter((x): x is string => !!x)))
      await notify(deps.db, {
        memberId: id,
        kind: "post.publish_failed",
        message: `"${post.title}" was not published: ${reason}`,
        link: `/posts/${post.id}`,
      });
    return { done: "failed", reason };
  }
  const actor: BlogActor = {
    memberId: scheduler?.id ?? null,
    email: scheduler?.email ?? null,
    name: scheduler?.name ?? "Scheduled publish",
  };
  const session: GuardSession = {
    member: {
      id: scheduler?.id ?? "",
      email: scheduler?.email ?? "",
      name: actor.name ?? "",
      appScope: null,
    },
    role: {
      id: "worker",
      key: null,
      name: "Scheduled publish",
      permissions: ["blog.view", "blog.write", "blog.publish"],
    },
  };
  const result = await savePost(deps, session, actor, postId, {
    statusForFile: "visible",
    ignoreDraft: true,
    coAuthor: scheduler ? { name: scheduler.name, email: scheduler.email } : SYSTEM_CO_AUTHOR,
    also: { status: "visible", scheduledAt: null, reviewNote: null },
  });
  if (result.ok) {
    await record(deps.db, {
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      action: "post.made_visible",
      targetType: "post",
      targetId: post.id,
      targetLabel: post.title,
      appSlug: post.appSlug,
      details: { commit: result.commitSha, scheduled: true },
    });
    const { site, branch } = await placeOf(deps);
    const live = goesLive(site, branch);
    for (const id of new Set([scheduler?.id, post.authorId].filter((x): x is string => !!x)))
      await notify(deps.db, {
        memberId: id,
        kind: "post.published",
        message: `The scheduled post "${post.title}" was published. ${live}`,
        link: `/posts/${post.id}`,
      });
    return { done: "published" };
  }
  const reason = result.message;
  const final = options.finalAttempt || permanent(result.status);
  if (!final) {
    await deps.db.update(posts).set({ lastError: reason, updatedAt: now }).where(eq(posts.id, post.id));
    return { done: "retry", reason };
  }
  await deps.db
    .update(posts)
    .set({ status: "failed", lastError: reason, updatedAt: now })
    .where(eq(posts.id, post.id));
  await record(deps.db, {
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    action: "post.publish_failed",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { reason },
  });
  const told = new Set<string>();
  for (const id of [scheduler?.id, post.authorId]) {
    if (!id || told.has(id)) continue;
    told.add(id);
    await notify(deps.db, {
      memberId: id,
      kind: "post.publish_failed",
      message: `"${post.title}" failed to publish: ${reason}`,
      link: `/posts/${post.id}`,
    });
  }
  return { done: "failed", reason };
}
