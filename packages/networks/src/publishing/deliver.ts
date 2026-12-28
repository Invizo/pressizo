import { randomUUID } from "node:crypto";
import { record } from "@studio/core/activity/record";
import { notify, notifyLatest } from "@studio/core/notifications/notify";
import { members, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { fetchLink, mediaByIds, type MediaRow } from "@studio/core/media/service";
import { and, asc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { AccountAccessError, getAccountCredentials, markReconnectNeeded } from "../accounts/keepalive";
import { ACCOUNT_MESSAGES } from "../accounts/messages";
import { adapterFor } from "../adapters";
import { AuthRevokedError, NetworkError, PermanentError, TemporaryError } from "../adapters/errors";
import type { PostMedia, PublishInput, RemotePost } from "../adapters/types";
import { NETWORK_LIMITS } from "../adapters/limits";
import { NETWORK_NAMES } from "../media-limits";
import { mediaFor, textFor, threadFor, type Variants } from "./compose";
import { PUBLISH_MESSAGES as M } from "./messages";
import { isTooLate, lateText } from "@studio/core/schedule/missed";
import { shortUrlFor } from "@studio/core/links/short-links";
import { approversOf } from "./approvers";
import { nowOf, staleBefore, type PublishDeps } from "./types";

/** Minutes between attempts after a temporary failure: 1, 5, 15, then every 60. A network's own retry-after wins when longer. */
export const BACKOFF_MINUTES = [1, 5, 15, 60] as const;
/** Attempts per account before the delivery is marked failed. */
export const MAX_ATTEMPTS = 5;
/** Posts older than this much before the crashed attempt began are never matched (clock skew, second precision). */
const MATCH_SLACK_MS = 5 * 60_000;

export type DeliveryOutcome =
  | { done: "published"; remoteId: string; remoteUrl: string | null; recovered: boolean }
  | { done: "retry"; at: Date; reason: string }
  | { done: "failed"; reason: string }
  | { done: "paused"; reason: string }
  | { done: "missed"; lateBySeconds: number }
  | { done: "skipped"; why: string };

type PostRow = typeof socialPosts.$inferSelect;
type DeliveryRow = typeof socialDeliveries.$inferSelect;
type AccountRow = typeof socialAccounts.$inferSelect;

const normal = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Which of a network's recent posts is the one a crashed send made: its text starts the same way, it is new
 * enough, and no other delivery already owns it. With no text to compare (a picture-only post) a single new
 * post is accepted, several are not (better to ask than to guess wrong).
 */
export function matchRecent(
  recent: RemotePost[],
  sent: { text: string; title?: string },
  taken: ReadonlySet<string>,
): RemotePost | null {
  const free = recent.filter((r) => !taken.has(r.remoteId));
  const want = normal(sent.text || sent.title || "").slice(0, 40);
  if (!want) return free.length === 1 ? free[0]! : null;
  return (
    free.find((r) => normal(r.text).includes(want) || normal(sent.title ?? "") === normal(r.text)) ?? null
  );
}

async function postMedia(deps: PublishDeps, rows: MediaRow[]): Promise<PostMedia[]> {
  return rows.map((row) => ({
    kind: row.mimeType.startsWith("video/") ? ("video" as const) : ("image" as const),
    mimeType: row.mimeType,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    altText: row.description || null,
    read: async () => new Uint8Array(await deps.media.store.get(row.storageKey)),
    publicUrl: () => fetchLink(deps.media, row),
  }));
}

async function inputFor(
  deps: PublishDeps,
  d: DeliveryRow,
  post: PostRow,
  account: AccountRow,
): Promise<PublishInput> {
  const variants = post.variants as Variants;
  const files = await mediaByIds(deps.media.db, post.mediaIds);
  const wanted = mediaFor(
    account.network,
    post.mediaIds.map((id) => ({ id })),
    variants,
  );
  const ordered = wanted.map(({ id }) => files.find((f) => f.id === id)).filter((f): f is MediaRow => !!f);
  const input: PublishInput = {
    text: textFor(account.network, post.mainText, variants),
    media: await postMedia(deps, ordered),
  };
  if (post.link) {
    let host = post.link;
    try {
      host = new URL(post.link).host;
    } catch {
      // keep the address itself as the card title
    }
    input.link = { url: await linkFor(deps, d, post.link, input.text, post, account), title: host };
  }
  if (account.network === "youtube") {
    input.title = variants.youtube?.title;
    input.privacy = variants.youtube?.privacy ?? "private";
  }
  return input;
}

/** The link as this account sends it: short when the post asks for it, unless only the original fits the limit. */
async function linkFor(
  deps: PublishDeps,
  d: DeliveryRow,
  link: string,
  text: string,
  post: PostRow,
  account: AccountRow,
): Promise<string> {
  if (!post.shortLinks) return link;
  const short = await shortUrlFor(deps.media.db, deps.accounts.appUrl, d.id, link);
  const { max, count } = NETWORK_LIMITS[account.network].text;
  return count(text, short) <= max ? short : link;
}

/** Recomputes a post's status from its deliveries. Call after any delivery changes. */
export async function refreshPostStatus(deps: PublishDeps, postId: string): Promise<PostRow["status"]> {
  const db = deps.media.db;
  const rows = await db
    .select({ status: socialDeliveries.status })
    .from(socialDeliveries)
    .where(eq(socialDeliveries.socialPostId, postId));
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const open = count("pending") + count("sending") + count("paused");
  const finished = rows.length - open;
  let status: PostRow["status"];
  if (rows.length === 0) status = "draft";
  else if (open === 0) {
    const ok = count("published");
    status =
      ok === rows.length
        ? "published"
        : ok === 0
          ? count("missed") === rows.length
            ? "missed"
            : "failed"
          : "partly_failed";
  } else status = count("sending") > 0 || finished > 0 ? "publishing" : "queued";
  await db
    .update(socialPosts)
    .set({ status, updatedAt: nowOf(deps) })
    .where(
      and(
        eq(socialPosts.id, postId),
        inArray(socialPosts.status, ["queued", "publishing", "published", "partly_failed", "failed"]),
      ),
    );
  return status;
}

async function claim(
  deps: PublishDeps,
  deliveryId: string,
): Promise<
  | { delivery: DeliveryRow; post: PostRow; account: AccountRow; previousAttempt: string | null; since: Date }
  | { missed: { delivery: DeliveryRow; post: PostRow; account: AccountRow; lateBySeconds: number } }
  | { skip: string }
> {
  const db = deps.media.db;
  const now = nowOf(deps);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ d: socialDeliveries, p: socialPosts, a: socialAccounts })
      .from(socialDeliveries)
      .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
      .where(eq(socialDeliveries.id, deliveryId))
      .for("update", { of: socialDeliveries });
    if (!row) return { skip: "no such delivery" };
    const { d, p, a } = row;
    if (p.status !== "queued" && p.status !== "publishing") return { skip: `post is ${p.status}` };
    if (d.status === "sending" && d.updatedAt > staleBefore(deps))
      return { skip: "another worker is sending it" };
    if (d.status !== "pending" && d.status !== "sending") return { skip: `delivery is ${d.status}` };
    if (d.status === "pending" && a.queuePaused) {
      // A sweep may have queued this job just before the queue was paused: hold it instead of sending.
      await tx
        .update(socialDeliveries)
        .set({ status: "paused", lastError: ACCOUNT_MESSAGES.queuePausedNote, updatedAt: now })
        .where(eq(socialDeliveries.id, deliveryId));
      return { skip: "the account's queue is paused" };
    }
    if (d.status === "pending") {
      const due = d.nextAttemptAt ?? p.scheduledAt ?? d.createdAt;
      if (due > now) return { skip: "not due yet" };
      // Never tried and far too late (the worker was down, or the queue paused): do not publish stale news.
      if (d.attempts === 0 && isTooLate(due, now)) {
        const [marked] = await tx
          .update(socialDeliveries)
          .set({ status: "missed", nextAttemptAt: null, lastError: M.missedReason, updatedAt: now })
          .where(and(eq(socialDeliveries.id, deliveryId), eq(socialDeliveries.status, "pending")))
          .returning();
        if (!marked) return { skip: "another worker handled it" };
        return {
          missed: {
            delivery: marked,
            post: p,
            account: a,
            lateBySeconds: Math.round((now.getTime() - due.getTime()) / 1000),
          },
        };
      }
    }
    // An attempt id exists when an earlier try may have reached the network (a crash, or a temporary error with
    // an unknown outcome). Keeping it lets idempotent networks dedupe and tells us to look before sending.
    const attemptId = d.attemptId ?? randomUUID();
    const [claimed] = await tx
      .update(socialDeliveries)
      .set({ status: "sending", attemptId, attempts: sql`${socialDeliveries.attempts} + 1`, updatedAt: now })
      .where(eq(socialDeliveries.id, deliveryId))
      .returning();
    await tx
      .update(socialPosts)
      .set({ status: "publishing", updatedAt: now })
      .where(and(eq(socialPosts.id, p.id), eq(socialPosts.status, "queued")));
    return { delivery: claimed!, post: p, account: a, previousAttempt: d.attemptId, since: d.updatedAt };
  });
}

async function finish(
  deps: PublishDeps,
  d: DeliveryRow,
  post: PostRow,
  account: AccountRow,
  patch: Partial<typeof socialDeliveries.$inferInsert>,
  log?: { action: string; details?: Record<string, unknown> },
) {
  const db = deps.media.db;
  await db
    .update(socialDeliveries)
    .set({ ...patch, updatedAt: nowOf(deps) })
    .where(eq(socialDeliveries.id, d.id));
  await refreshPostStatus(deps, post.id);
  if (log)
    await record(db, {
      action: log.action,
      memberId: null,
      targetType: "social_post",
      targetId: post.id,
      targetLabel: `${NETWORK_NAMES[account.network]}: ${account.name}`,
      details: { network: account.network, account: account.name, ...log.details },
    });
}

/**
 * Sends one post to one account, exactly once.
 *
 * 1. Claim: in one transaction the row goes pending -> sending with an attempt id (or, when a worker died, a
 *    `sending` row older than `staleSendingSeconds` is taken over). Two workers can never both claim.
 * 2. Before sending again after an unknown outcome (the attempt id already existed) the account's recent posts
 *    are read with `findRecent`; a match is recorded as published and nothing is sent. If that lookup fails the
 *    delivery waits and tries later rather than risking a second post.
 * 3. The network call carries the attempt id (X and Bluesky use it as their idempotency key).
 * 4. Result: published (remote id and url stored), retry with backoff, failed with the network's reason, or
 *    paused when the account needs reconnecting.
 * An unexpected error leaves the row `sending`: the outcome is unknown, so the next run takes the recovery path.
 */
export async function deliverOne(deps: PublishDeps, deliveryId: string): Promise<DeliveryOutcome> {
  const claimed = await claim(deps, deliveryId);
  if ("skip" in claimed) return { done: "skipped", why: claimed.skip };
  if ("missed" in claimed) {
    const { delivery, post, account, lateBySeconds } = claimed.missed;
    await finish(
      deps,
      delivery,
      post,
      account,
      {},
      { action: "social.delivery_missed", details: { lateBySeconds } },
    );
    if (post.authorId)
      await notify(deps.media.db, {
        memberId: post.authorId,
        kind: "social.missed",
        message: M.missedNotice(NETWORK_NAMES[account.network], account.name, lateText(lateBySeconds)),
        link: "/queue",
      });
    return { done: "missed", lateBySeconds };
  }
  const { delivery: d, post, account, previousAttempt, since } = claimed;
  const db = deps.media.db;

  let credentials;
  try {
    ({ credentials } = await getAccountCredentials(deps.accounts, account.id));
  } catch (error) {
    if (error instanceof AccountAccessError) {
      const gone = error.code === "disconnected" || error.code === "not_found";
      if (gone) {
        await finish(
          deps,
          d,
          post,
          account,
          { status: "failed", errorKind: "account", lastError: M.accountDisconnected, attemptId: null },
          { action: "social.delivery_failed", details: { reason: M.accountDisconnected } },
        );
        return { done: "failed", reason: M.accountDisconnected };
      }
      await finish(
        deps,
        d,
        post,
        account,
        {
          status: "paused",
          errorKind: "auth",
          lastError: ACCOUNT_MESSAGES.pausedPost,
          attempts: Math.max(0, d.attempts - 1),
        },
        { action: "social.delivery_paused" },
      );
      return { done: "paused", reason: error.message };
    }
    // Refreshing the token failed for a reason that may pass (network down): wait and try again.
    return scheduleRetry(
      deps,
      d,
      post,
      account,
      error instanceof Error ? error.message : "Could not read the saved access",
      null,
      false,
    );
  }

  const adapter = adapterFor(account.network, {
    settings: deps.accounts.settings[account.network],
    fetch: deps.accounts.fetch,
    now: deps.accounts.now,
    sleep: deps.sleep,
  });
  const target = { externalId: account.externalId, handle: account.handle };

  try {
    const input = await inputFor(deps, d, post, account);
    if (previousAttempt) {
      // Outcome of the earlier try is unknown: look for the post before sending.
      const taken = new Set(
        (
          await db
            .select({
              remoteId: socialDeliveries.remoteId,
              commentId: socialDeliveries.commentRemoteId,
              threadIds: socialDeliveries.threadIds,
            })
            .from(socialDeliveries)
            .where(and(eq(socialDeliveries.accountId, account.id), isNotNull(socialDeliveries.remoteId)))
        ).flatMap((r) => [r.remoteId!, r.commentId ?? r.remoteId!, ...r.threadIds]),
      );
      const recent = await adapter.findRecent(
        credentials,
        target,
        new Date(since.getTime() - MATCH_SLACK_MS),
      );
      const found = matchRecent(recent, { text: input.text, title: input.title }, taken);
      if (found) return markPublished(deps, d, post, account, found.remoteId, found.url, true);
    }
    const result = await adapter.publish(credentials, target, input, d.attemptId!);
    return markPublished(deps, d, post, account, result.remoteId, result.url, false);
  } catch (error) {
    if (error instanceof AuthRevokedError) {
      await markReconnectNeeded(deps.accounts, account.id, error.message);
      await finish(
        deps,
        d,
        post,
        account,
        {
          status: "paused",
          errorKind: "auth",
          lastError: ACCOUNT_MESSAGES.pausedPost,
          attempts: Math.max(0, d.attempts - 1),
        },
        { action: "social.delivery_paused", details: { reason: error.message.slice(0, 200) } },
      );
      return { done: "paused", reason: error.message };
    }
    if (error instanceof PermanentError) {
      // The network's own words stay in the activity log; the post shows a plain reason.
      const reason = error.reason === "duplicate" ? M.duplicateReason : error.message;
      await finish(
        deps,
        d,
        post,
        account,
        { status: "failed", errorKind: "permanent", lastError: reason.slice(0, 500), attemptId: null },
        {
          action: "social.delivery_failed",
          details: { reason: error.message.slice(0, 200), kind: error.reason },
        },
      );
      await tell(deps, post, account, reason);
      return { done: "failed", reason };
    }
    if (error instanceof TemporaryError)
      return scheduleRetry(deps, d, post, account, error.message, error.retryAfterSeconds, true);
    if (error instanceof NetworkError) throw error;
    // Unknown failure after the claim: leave `sending` so the recovery path checks the network first.
    await db
      .update(socialDeliveries)
      .set({
        lastError: "Unexpected error while sending. The Studio checks the network before trying again.",
        updatedAt: nowOf(deps),
      })
      .where(eq(socialDeliveries.id, d.id));
    throw error;
  }
}

/**
 * A final failure: the post is kept, and its author and the approvers who can see the account are told in the
 * Studio and by email. A mail server that is down never undoes the failure record.
 */
async function tell(deps: PublishDeps, post: PostRow, account: AccountRow, reason: string) {
  const db = deps.media.db;
  const name = NETWORK_NAMES[account.network];
  const people = new Map<string, string | null>();
  if (post.authorId) {
    const [author] = await db
      .select({ id: members.id, email: members.email, status: members.status })
      .from(members)
      .where(eq(members.id, post.authorId));
    if (author && author.status === "active") people.set(author.id, author.email);
  }
  const ids = (
    await db
      .select({ id: socialDeliveries.accountId })
      .from(socialDeliveries)
      .where(eq(socialDeliveries.socialPostId, post.id))
  ).map((r) => r.id);
  for (const a of await approversOf(deps, ids)) people.set(a.id, a.email);
  const link = `${deps.accounts.appUrl.replace(/\/$/, "")}/compose?post=${post.id}`;
  for (const [memberId, email] of people) {
    await notify(db, {
      memberId,
      kind: "social.failed",
      message: M.failedNotice(name, account.name, reason),
      link: `/compose?post=${post.id}`,
    });
    if (!email) continue;
    try {
      await deps.accounts.mailer.send({
        to: email,
        subject: M.failedMailSubject(name, account.name),
        text: M.failedMailBody(name, account.name, post.mainText, reason, link),
      });
    } catch {
      // The notice in the Studio is the fallback when mail is down.
    }
  }
}

/**
 * Tells the author and the member who approved the post where it is published so far: one notice per post, which names
 * more accounts as they follow. The post's row is locked, because its accounts can finish at the same moment.
 */
async function tellPublished(deps: PublishDeps, postId: string) {
  await deps.media.db.transaction(async (tx) => {
    const [post] = await tx.select().from(socialPosts).where(eq(socialPosts.id, postId)).for("update");
    if (!post) return;
    const reached = await tx
      .select({ network: socialAccounts.network, name: socialAccounts.name })
      .from(socialDeliveries)
      .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
      .where(and(eq(socialDeliveries.socialPostId, postId), eq(socialDeliveries.status, "published")))
      .orderBy(asc(socialAccounts.name));
    const accounts = reached
      .map((a) => ({ network: NETWORK_NAMES[a.network], name: a.name }))
      .sort((a, b) => a.network.localeCompare(b.network));
    const people = new Set([post.authorId, post.approvedBy].filter((id): id is string => !!id));
    for (const memberId of people)
      await notifyLatest(tx, {
        memberId,
        kind: "social.published",
        message: M.publishedNotice(accounts, post.mainText),
        link: `/compose?post=${postId}`,
      });
  });
}

async function markPublished(
  deps: PublishDeps,
  d: DeliveryRow,
  post: PostRow,
  account: AccountRow,
  remoteId: string,
  remoteUrl: string | null,
  recovered: boolean,
): Promise<DeliveryOutcome> {
  const now = nowOf(deps);
  const late = post.scheduledAt
    ? Math.max(0, Math.round((now.getTime() - post.scheduledAt.getTime()) / 1000))
    : null;
  await finish(
    deps,
    d,
    post,
    account,
    {
      status: "published",
      remoteId,
      remoteUrl,
      publishedAt: now,
      lateBySeconds: late,
      errorKind: null,
      lastError: null,
      nextAttemptAt: null,
      // The rest of a thread and the first comment follow on a course of their own (comment.ts).
      ...((post.firstComment || threadFor(account.network, post.variants as Variants).length > 0) &&
      deps.accounts.settings[account.network].comments
        ? { commentStatus: "waiting" as const, commentAt: now }
        : {}),
    },
    { action: "social.delivery_published", details: { remoteId, recovered } },
  );
  await tellPublished(deps, post.id);
  return { done: "published", remoteId, remoteUrl, recovered };
}

async function scheduleRetry(
  deps: PublishDeps,
  d: DeliveryRow,
  post: PostRow,
  account: AccountRow,
  reason: string,
  retryAfterSeconds: number | null,
  mayHaveReachedNetwork: boolean,
): Promise<DeliveryOutcome> {
  if (d.attempts >= MAX_ATTEMPTS) {
    const message = `${reason} It was tried ${d.attempts} times.`.slice(0, 500);
    await finish(
      deps,
      d,
      post,
      account,
      { status: "failed", errorKind: "temporary", lastError: message, nextAttemptAt: null },
      { action: "social.delivery_failed", details: { reason: message.slice(0, 200), attempts: d.attempts } },
    );
    await tell(deps, post, account, message);
    return { done: "failed", reason: message };
  }
  const minutes = BACKOFF_MINUTES[Math.min(d.attempts - 1, BACKOFF_MINUTES.length - 1)]!;
  const waitMs = Math.max(minutes * 60_000, (retryAfterSeconds ?? 0) * 1000);
  const at = new Date(nowOf(deps).getTime() + waitMs);
  await finish(deps, d, post, account, {
    status: "pending",
    errorKind: "temporary",
    lastError: `${reason} ${M.retryBackoff(Math.ceil(waitMs / 60_000))}`.slice(0, 500),
    nextAttemptAt: at,
    // Without a possible send there is nothing to look for next time.
    attemptId: mayHaveReachedNetwork ? d.attemptId : null,
  });
  return { done: "retry", at, reason };
}

/** Deliveries a sweep should hand to workers: pending and due, plus `sending` rows a dead worker left behind. */
export async function dueDeliveryIds(deps: PublishDeps, limit = 200): Promise<string[]> {
  const db = deps.media.db;
  const now = nowOf(deps);
  const rows = await db
    .select({ id: socialDeliveries.id })
    .from(socialDeliveries)
    .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
    .where(
      and(
        inArray(socialPosts.status, ["queued", "publishing"]),
        or(
          and(
            eq(socialDeliveries.status, "pending"),
            sql`coalesce(${socialDeliveries.nextAttemptAt}, ${socialPosts.scheduledAt}, ${socialDeliveries.createdAt}) <= ${now.toISOString()}::timestamptz`,
          ),
          and(eq(socialDeliveries.status, "sending"), lt(socialDeliveries.updatedAt, staleBefore(deps))),
        ),
      ),
    )
    .limit(limit);
  return rows.map((r) => r.id);
}
