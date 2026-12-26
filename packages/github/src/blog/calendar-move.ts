import { moveTarget } from "@studio/core/calendar/days";
import { toLocalInput } from "@studio/core/blog/time";
import { getPost } from "@studio/core/blog/list";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import type { Failure } from "../deps";
import type { BlogActor } from "./create";
import type { PostDeps } from "./save";
import { schedulePost, type VisibilityOutcome } from "./visibility";

const bad = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

/**
 * Moves a scheduled blog post to another day (same time of day, or `time`, "HH:mm"). It is the blog's own
 * scheduling: same permission ("make visible"), same checks (real time, not in the past, the text still
 * passes), same activity entry. Only a scheduled post moves; a visible one stays where it is.
 */
export async function moveScheduledPost(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  options: { day: string; time?: string | null },
): Promise<VisibilityOutcome> {
  if (!effectivePermissions(session).includes("blog.publish"))
    return bad(403, "forbidden", "You may not change which posts are visible.");
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.status !== "scheduled" || !post.scheduledAt)
    return bad(409, "not_movable", "Only a scheduled post can be moved on the calendar.");
  const at = moveTarget(post.scheduledAt, options.day, deps.timeZone, options.time);
  if (!at)
    return bad(400, "bad_time", `That is not a real time in ${deps.timeZone}. Choose a date and a time.`);
  return schedulePost(deps, session, actor, postId, toLocalInput(at, deps.timeZone));
}
