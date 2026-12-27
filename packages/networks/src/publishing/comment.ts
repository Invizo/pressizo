import { randomUUID } from "node:crypto";
import { record } from "@studio/core/activity/record";
import { socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { replaceUrls, shortUrlFor } from "@studio/core/links/short-links";
import { notify } from "@studio/core/notifications/notify";
import { isTooLate } from "@studio/core/schedule/missed";
import { and, eq, lte, sql } from "drizzle-orm";
import { AccountAccessError, getAccountCredentials, markReconnectNeeded } from "../accounts/keepalive";
import { adapterFor } from "../adapters";
import { AuthRevokedError, PermanentError, TemporaryError } from "../adapters/errors";
import { NETWORK_LIMITS } from "../adapters/limits";
import { NETWORK_NAMES } from "../media-limits";
import { BACKOFF_MINUTES, MAX_ATTEMPTS } from "./deliver";
import { PUBLISH_MESSAGES as M } from "./messages";
import { nowOf, staleBefore, type PublishDeps } from "./types";

type PostRow = typeof socialPosts.$inferSelect;
type DeliveryRow = typeof socialDeliveries.$inferSelect;
type AccountRow = typeof socialAccounts.$inferSelect;

export type CommentOutcome =
  | { done: "published"; remoteId: string }
  | { done: "retry"; at: Date; reason: string }
  | { done: "waiting"; reason: string }
  | { done: "failed"; reason: string }
  | { done: "skipped"; why: string };

/** Comments a sweep should hand to workers. One whose account has to be reconnected, or is paused, stays where it is. */
export async function dueCommentIds(deps: PublishDeps, limit = 200): Promise<string[]> {
  const now = nowOf(deps);
  const rows = await deps.media.db
    .select({ id: socialDeliveries.id })
    .from(socialDeliveries)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
    .where(
      sql`(${and(
        eq(socialDeliveries.commentStatus, "waiting"),
        lte(socialDeliveries.commentAt, now),
        eq(socialAccounts.queuePaused, false),
        sql`${socialAccounts.status} <> 'reconnect_needed'`,
      )}) or (${and(eq(socialDeliveries.commentStatus, "sending"), lte(socialDeliveries.commentAt, staleBefore(deps)))})`,
    )
    .limit(limit);
  return rows.map((r) => r.id);
}

type Claimed = { d: DeliveryRow; p: PostRow; a: AccountRow; interrupted: boolean; dueAt: Date | null };

async function claim(deps: PublishDeps, deliveryId: string): Promise<Claimed | { skip: string }> {
  const now = nowOf(deps);
  return deps.media.db.transaction(async (tx) => {
    const [row] = await tx
      .select({ d: socialDeliveries, p: socialPosts, a: socialAccounts })
      .from(socialDeliveries)
      .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
      .where(eq(socialDeliveries.id, deliveryId))
      .for("update", { of: socialDeliveries });
    if (!row) return { skip: "no such delivery" };
    const { d, a } = row;
    if (d.status !== "published" || !d.remoteId || !row.p.firstComment)
      return { skip: "nothing to comment on" };
    const interrupted = d.commentStatus === "sending";
    if (interrupted) {
      if (d.commentAt && d.commentAt > staleBefore(deps)) return { skip: "another worker is sending it" };
    } else {
      if (d.commentStatus !== "waiting") return { skip: `comment is ${d.commentStatus ?? "not wanted"}` };
      if (d.commentAt && d.commentAt > now) return { skip: "not due yet" };
      if (a.queuePaused) return { skip: "the account's queue is paused" };
    }
    const [claimed] = await tx
      .update(socialDeliveries)
      .set({
        commentStatus: "sending",
        commentAttemptId: d.commentAttemptId ?? randomUUID(),
        commentAttempts: sql`${socialDeliveries.commentAttempts} + 1`,
        commentAt: now,
      })
      .where(eq(socialDeliveries.id, deliveryId))
      .returning();
    return { ...row, d: claimed!, interrupted, dueAt: d.commentAt };
  });
}

/** The comment as this account sends it: web addresses short when the post asks for it and the result still fits. */
async function commentText(deps: PublishDeps, p: PostRow, d: DeliveryRow, a: AccountRow): Promise<string> {
  const text = p.firstComment!;
  if (!p.shortLinks) return text;
  const short = await replaceUrls(text, (url) => shortUrlFor(deps.media.db, deps.accounts.appUrl, d.id, url));
  const { max, count } = NETWORK_LIMITS[a.network].comment;
  return count(short) <= max ? short : text;
}

/** True when the network certainly did not take the comment. No answer, a timeout or a fault on its side leave it open. */
const refused = (error: TemporaryError) => error.status >= 400 && error.status < 500 && error.status !== 408;

/**
 * Adds the first comment under a post that is already published. The post and its delivery keep their status whatever
 * happens here. A comment whose outcome is unknown is sent again only on networks that recognise the repeat; on the
 * others it stops and asks a member to look, because a second comment is worse than a missing one.
 */
export async function commentOne(deps: PublishDeps, deliveryId: string): Promise<CommentOutcome> {
  const claimed = await claim(deps, deliveryId);
  if ("skip" in claimed) return { done: "skipped", why: claimed.skip };
  const { d, p, a, interrupted, dueAt } = claimed;
  const db = deps.media.db;
  const name = NETWORK_NAMES[a.network];
  const set = (patch: Partial<typeof socialDeliveries.$inferInsert>) =>
    db.update(socialDeliveries).set(patch).where(eq(socialDeliveries.id, d.id));
  const log = (action: string, details: Record<string, unknown>) =>
    record(db, {
      action,
      memberId: null,
      targetType: "social_post",
      targetId: p.id,
      targetLabel: `${name}: ${a.name}`,
      details: { network: a.network, account: a.name, ...details },
    });
  const fail = async (reason: string, mayHaveArrived = false): Promise<CommentOutcome> => {
    const message = reason.slice(0, 500);
    await set({
      commentStatus: "failed",
      // Kept, a member's retry carries the same key and the network recognises the repeat.
      commentAttemptId: mayHaveArrived ? d.commentAttemptId : null,
      commentError: message,
    });
    await log("social.comment_failed", { reason: reason.slice(0, 200) });
    if (p.authorId)
      await notify(db, {
        memberId: p.authorId,
        kind: "social.failed",
        message: M.commentFailedNotice(name, a.name, reason).slice(0, 480),
        link: `/compose?post=${p.id}`,
      });
    return { done: "failed", reason: message };
  };
  const waitForAccount = async (reason: string): Promise<CommentOutcome> => {
    await set({
      commentStatus: "waiting",
      commentAttempts: Math.max(0, d.commentAttempts - 1),
      commentError: M.commentNeedsReconnect,
    });
    return { done: "waiting", reason };
  };
  const again = async (reason: string, retryAfterSeconds: number | null): Promise<CommentOutcome> => {
    if (d.commentAttempts >= MAX_ATTEMPTS)
      return fail(`${reason} It was tried ${d.commentAttempts} times.`, true);
    const minutes = BACKOFF_MINUTES[Math.min(d.commentAttempts - 1, BACKOFF_MINUTES.length - 1)]!;
    const waitMs = Math.max(minutes * 60_000, (retryAfterSeconds ?? 0) * 1000);
    const at = new Date(nowOf(deps).getTime() + waitMs);
    await set({
      commentStatus: "waiting",
      commentAt: at,
      commentError: `${reason} ${M.retryBackoff(Math.ceil(waitMs / 60_000))}`.slice(0, 500),
    });
    return { done: "retry", at, reason };
  };

  const adapter = adapterFor(a.network, {
    settings: deps.accounts.settings[a.network],
    fetch: deps.accounts.fetch,
    now: deps.accounts.now,
    sleep: deps.sleep,
  });
  if (interrupted && !adapter.commentRepeatable) return fail(M.commentUnknown(name));

  if (!interrupted && dueAt && isTooLate(dueAt, nowOf(deps))) return fail(M.commentTooLate);

  let credentials;
  try {
    ({ credentials } = await getAccountCredentials(deps.accounts, a.id));
  } catch (error) {
    if (error instanceof AccountAccessError)
      return error.code === "disconnected" || error.code === "not_found"
        ? fail(M.commentDisconnected)
        : waitForAccount(error.message);
    return again(error instanceof Error ? error.message : "Could not read the saved access.", null);
  }
  const text = await commentText(deps, p, d, a);
  try {
    const remoteId = await adapter.comment(
      credentials,
      { externalId: a.externalId, handle: a.handle },
      d.remoteId!,
      text,
      d.commentAttemptId!,
    );
    await set({
      commentStatus: "published",
      commentRemoteId: remoteId,
      commentError: null,
      commentAt: nowOf(deps),
    });
    await log("social.comment_published", { remoteId });
    return { done: "published", remoteId };
  } catch (error) {
    if (error instanceof AuthRevokedError) {
      await markReconnectNeeded(deps.accounts, a.id, error.message);
      return waitForAccount(error.message);
    }
    if (error instanceof PermanentError)
      return fail(error.reason === "forbidden" ? `${error.message} ${M.commentPermission}` : error.message);
    if (error instanceof TemporaryError)
      return refused(error) || adapter.commentRepeatable
        ? again(error.message, error.retryAfterSeconds)
        : fail(`${error.message} ${M.commentUnknown(name)}`);
    // Unexpected: the row stays `sending`, and the sweep takes it up again as interrupted.
    throw error;
  }
}
