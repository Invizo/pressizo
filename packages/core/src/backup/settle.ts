import { and, eq, inArray, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  accessTokens,
  emailChanges,
  oauthGrants,
  posts,
  sessions,
  socialDeliveries,
  socialPosts,
  verifications,
  websiteKeys,
} from "../db/schema";
import { keepWebsitePause } from "../website/keys";

export const PASSED_MESSAGE =
  "Its time passed between the backup and the import, so it was not sent. It may be online already: look there before you choose a new time.";

const COMMENT_PASSED_MESSAGE =
  "The first comment was still to be added when the backup was made. It may be there already: look at the post before you try again.";

/**
 * Makes a restored database safe to start with. What it holds is the state of the past, and three things must not come
 * back to life: sessions, access that was ended since, and posts whose time has passed, which may be online already.
 * `before` is the database it replaces, when there is one.
 */
export async function settleRestored(
  db: Db,
  now: Date,
  before: Db | null = null,
): Promise<{ missed: number }> {
  await db.delete(sessions);
  await db.delete(verifications);
  await db.delete(emailChanges);

  // Statuses of a delivery that is still to be sent.
  const open = ["pending", "paused", "sending"] as const;
  const sentSince = before
    ? (
        await before
          .select({ id: socialDeliveries.id })
          .from(socialDeliveries)
          .where(notInArray(socialDeliveries.status, ["pending", "paused"]))
      ).map((d) => d.id)
    : [];
  const waiting = await db
    .select({ id: socialDeliveries.id, postId: socialPosts.id })
    .from(socialDeliveries)
    .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
    .where(
      and(
        inArray(socialPosts.status, ["queued", "publishing"]),
        inArray(socialDeliveries.status, [...open]),
        or(
          lte(
            sql`coalesce(${socialDeliveries.nextAttemptAt}, ${socialPosts.scheduledAt}, ${socialDeliveries.createdAt})`,
            sql`${now.toISOString()}::timestamptz`,
          ),
          eq(socialDeliveries.status, "sending"),
          sentSince.length > 0 ? inArray(socialDeliveries.id, sentSince) : undefined,
        ),
      ),
    );
  if (waiting.length > 0)
    await db
      .update(socialDeliveries)
      .set({ status: "missed", nextAttemptAt: null, lastError: PASSED_MESSAGE, updatedAt: now })
      .where(
        inArray(
          socialDeliveries.id,
          waiting.map((d) => d.id),
        ),
      );
  for (const postId of new Set(waiting.map((d) => d.postId))) {
    const rows = await db
      .select({ status: socialDeliveries.status })
      .from(socialDeliveries)
      .where(eq(socialDeliveries.socialPostId, postId));
    const has = (...statuses: string[]) => rows.some((r) => statuses.includes(r.status));
    // The rules of refreshPostStatus() in packages/networks, for a post with at least one missed delivery.
    const status = has(...open)
      ? "publishing"
      : has("published")
        ? "partly_failed"
        : rows.every((r) => r.status === "missed")
          ? "missed"
          : "failed";
    await db.update(socialPosts).set({ status, updatedAt: now }).where(eq(socialPosts.id, postId));
  }
  // The same for a first comment: the backup cannot tell whether it was added in the meantime.
  await db
    .update(socialDeliveries)
    .set({ commentStatus: "failed", commentAttemptId: null, commentError: COMMENT_PASSED_MESSAGE })
    .where(inArray(socialDeliveries.commentStatus, ["waiting", "sending"]));
  const blog = await db
    .update(posts)
    .set({ status: "failed", lastError: PASSED_MESSAGE, updatedAt: now })
    .where(and(eq(posts.status, "scheduled"), isNull(posts.deletedAt), lte(posts.scheduledAt, now)))
    .returning({ id: posts.id });

  if (before) {
    const tokens = await before
      .select({ id: accessTokens.id })
      .from(accessTokens)
      .where(isNull(accessTokens.revokedAt));
    const grants = await before
      .select({ id: oauthGrants.id })
      .from(oauthGrants)
      .where(isNull(oauthGrants.endedAt));
    const keys = await before
      .select({ id: websiteKeys.id })
      .from(websiteKeys)
      .where(isNull(websiteKeys.endedAt));
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    await db
      .update(accessTokens)
      .set({ revokedAt: now })
      .where(and(isNull(accessTokens.revokedAt), notInArray(accessTokens.id, ids(tokens))));
    await db
      .update(oauthGrants)
      .set({ endedAt: now, endedReason: "owner" })
      .where(and(isNull(oauthGrants.endedAt), notInArray(oauthGrants.id, ids(grants))));
    await db
      .update(websiteKeys)
      .set({ endedAt: now })
      .where(and(isNull(websiteKeys.endedAt), notInArray(websiteKeys.id, ids(keys))));
    await keepWebsitePause(before, db);
  }
  return { missed: new Set(waiting.map((d) => d.postId)).size + blog.length };
}
