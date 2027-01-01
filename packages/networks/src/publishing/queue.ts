import { record } from "@studio/core/activity/record";
import { shortLabel } from "@studio/core/activity/short-label";
import { socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { notify } from "@studio/core/notifications/notify";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { and, eq, inArray } from "drizzle-orm";
import { getManagedAccount, listAccounts, type AccountView } from "../accounts/accounts";
import { nowOf, type Scope } from "../accounts/context";
import { resumeAccountQueue } from "../accounts/connect";
import { pauseAccountQueue } from "../accounts/keepalive";
import { ACCOUNT_MESSAGES } from "../accounts/messages";
import type { AccountActor, AccountDeps } from "../accounts/types";
import { slotsForAccount, nextFreeSlotFor } from "../schedule/slots";
import { PUBLISH_MESSAGES as M } from "./messages";
import { activateDeliveries, loadVisiblePost, type SocialPostRow } from "./posts";
import { failure, nowOf as publishClock, type Failure, type PublishDeps } from "./types";

const has = (session: GuardSession, permission: string) => effectivePermissions(session).includes(permission);
const actorOf = (session: GuardSession, ip?: string | null) => ({
  memberId: session.member.id,
  actorEmail: session.member.email,
  actorName: session.member.name,
  ip: ip ?? null,
});

/** Post states the queue shows: what is waiting, due, being sent, or needs someone to act. */
const QUEUE_STATUSES = [
  "waiting_approval",
  "queued",
  "publishing",
  "partly_failed",
  "failed",
  "missed",
] as const;

export type QueueItem = {
  postId: string;
  deliveryId: string;
  mainText: string;
  authorName: string;
  /** The post's status as a whole. */
  status: SocialPostRow["status"];
  /** This account's own status. */
  deliveryStatus: string;
  at: Date | null;
  attempts: number;
  note: string | null;
  otherAccounts: number;
};

export type QueueGroup = {
  account: Pick<
    AccountView,
    "id" | "network" | "name" | "handle" | "status" | "queuePaused" | "slots" | "manageable"
  >;
  /** The posting times in force for this account (its own, or the workspace's). */
  slots: string[];
  items: QueueItem[];
};

/**
 * The Queue page's data: for each account the member can see, its upcoming and unresolved posts in time order.
 * A post that touches an account outside a scoped member's apps is left out, as everywhere else.
 */
export async function listQueue(deps: PublishDeps, session: GuardSession): Promise<QueueGroup[]> {
  const db = deps.media.db;
  const visible = await listAccounts(deps.accounts, session.member.appScope);
  const ids = visible.map((a) => a.id);
  if (ids.length === 0) return [];
  const rows = await db
    .select({ d: socialDeliveries, p: socialPosts })
    .from(socialDeliveries)
    .innerJoin(socialPosts, eq(socialPosts.id, socialDeliveries.socialPostId))
    .where(inArray(socialPosts.status, [...QUEUE_STATUSES]));
  const accountsOfPost = new Map<string, string[]>();
  for (const r of rows) accountsOfPost.set(r.p.id, [...(accountsOfPost.get(r.p.id) ?? []), r.d.accountId]);
  const seen = new Set(ids);
  const scoped = session.member.appScope !== null;
  const groups: QueueGroup[] = [];
  for (const account of visible) {
    const items: QueueItem[] = rows
      .filter((r) => r.d.accountId === account.id)
      .filter((r) => !scoped || (accountsOfPost.get(r.p.id) ?? []).every((a) => seen.has(a)))
      .map((r) => ({
        postId: r.p.id,
        deliveryId: r.d.id,
        mainText: r.p.mainText,
        authorName: r.p.authorName,
        status: r.p.status,
        deliveryStatus: r.d.status,
        at:
          r.d.status === "pending" || r.d.status === "paused"
            ? (r.d.nextAttemptAt ?? r.p.scheduledAt)
            : r.p.scheduledAt,
        attempts: r.d.attempts,
        note: r.d.lastError,
        otherAccounts: (accountsOfPost.get(r.p.id) ?? []).length - 1,
      }))
      .sort((a, b) => (a.at?.getTime() ?? Infinity) - (b.at?.getTime() ?? Infinity));
    groups.push({
      account: {
        id: account.id,
        network: account.network,
        name: account.name,
        handle: account.handle,
        status: account.status,
        queuePaused: account.queuePaused,
        slots: account.slots,
        manageable: account.manageable,
      },
      slots: await slotsForAccount(deps.accounts, account.id),
      items,
    });
  }
  return groups;
}

// Pause and resume

export type PauseResult = { ok: true; paused: number } | Failure;

/** Stops an account's queue: queued posts wait, new ones start paused, other accounts carry on. Needs "social.accounts" (checked by the route). */
export async function pauseQueue(
  deps: AccountDeps,
  actor: AccountActor,
  scope: Scope,
  accountId: string,
): Promise<PauseResult> {
  const found = await getManagedAccount(deps, scope, accountId);
  if (!found.ok) return found;
  const { account } = found;
  await deps.db
    .update(socialAccounts)
    .set({ queuePaused: true, updatedAt: nowOf(deps) })
    .where(eq(socialAccounts.id, accountId));
  const paused = await pauseAccountQueue(deps, accountId, ACCOUNT_MESSAGES.queuePausedNote);
  await record(deps.db, {
    action: "account.queue_paused",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "social_account",
    targetId: accountId,
    targetLabel: account.name,
    ip: actor.ip ?? null,
    details: { network: account.network, pausedPosts: paused },
  });
  return { ok: true, paused };
}

export type ResumeResult = { ok: true; resumed: number } | Failure;

/** Starts an account's queue again. An account that needs reconnecting stays paused until it is reconnected. */
export async function resumeQueue(
  deps: AccountDeps,
  actor: AccountActor,
  scope: Scope,
  accountId: string,
): Promise<ResumeResult> {
  const found = await getManagedAccount(deps, scope, accountId);
  if (!found.ok) return found;
  const { account } = found;
  if (account.status !== "connected")
    return failure(409, "needs_reconnect", ACCOUNT_MESSAGES.resumeNeedsReconnect(account.name));
  const resumed = await resumeAccountQueue(deps, accountId);
  await record(deps.db, {
    action: "account.queue_resumed",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "social_account",
    targetId: accountId,
    targetLabel: account.name,
    ip: actor.ip ?? null,
    details: { network: account.network, resumedPosts: resumed },
  });
  return { ok: true, resumed };
}

// Posts

type Common = { ip?: string | null };

/** May this member change this post's place in the queue? Schedulers and approvers any; a Writer only their own. */
export function mayManage(session: GuardSession, post: Pick<SocialPostRow, "authorId">): boolean {
  if (has(session, "social.schedule") || has(session, "social.approve")) return true;
  return has(session, "social.draft") && post.authorId === session.member.id;
}

export type RescheduleResult =
  { ok: true; status: "queued" | "waiting_approval"; scheduledAt: Date } | Failure;

/**
 * Moves a waiting, queued or missed post to another time (`at`, or the next free slot after its current time with
 * `slot: "next"`). A waiting post stays waiting; queued and missed ones need "schedule without approval".
 */
export async function rescheduleSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: Common & ({ at: Date | null; slot?: undefined } | { at: Date | null; slot: "next"; zone: string }),
): Promise<RescheduleResult> {
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post, deliveries } = found;
  if (!mayManage(session, post)) return failure(403, "forbidden", M.cannotChangeQueue);
  if (post.status === "publishing") return failure(409, "being_sent", M.beingSent);
  if (post.status !== "queued" && post.status !== "waiting_approval" && post.status !== "missed")
    return failure(409, "not_reschedulable", M.notReschedulable);
  if (post.status !== "waiting_approval" && !has(session, "social.schedule"))
    return failure(403, "forbidden", M.cannotChangeQueue);
  const now = publishClock(deps);
  let at = options.at;
  if (options.slot === "next") {
    at = await nextFreeSlotFor(
      deps.accounts,
      deliveries.map((d) => d.accountId),
      options.zone,
      { exceptPostId: id, from: post.scheduledAt && post.scheduledAt > now ? post.scheduledAt : undefined },
    );
    if (!at) return failure(409, "no_free_slot", M.noFreeSlot);
  }
  if (!at) return failure(400, "time_needed", M.timeNeeded);
  if (at.getTime() <= now.getTime()) return failure(400, "past_time", M.pastTime);
  const waiting = post.status === "waiting_approval";
  const changed = await db
    .update(socialPosts)
    .set({ status: waiting ? "waiting_approval" : "queued", scheduledAt: at, updatedAt: now })
    .where(and(eq(socialPosts.id, id), eq(socialPosts.status, post.status)))
    .returning({ id: socialPosts.id });
  if (changed.length === 0) return failure(409, "changed", M.changedMeanwhile);
  if (!waiting) await activateDeliveries(deps, id, at);
  await record(db, {
    ...actorOf(session, options.ip),
    action: "social.rescheduled",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(post.mainText),
    details: { from: post.scheduledAt?.toISOString() ?? null, to: at.toISOString() },
  });
  return { ok: true, status: waiting ? "waiting_approval" : "queued", scheduledAt: at };
}

/** Makes a queued or missed post due now. A post still waiting for approval has to be approved first. */
export async function publishNow(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: Common = {},
): Promise<{ ok: true } | Failure> {
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post } = found;
  if (!has(session, "social.schedule")) return failure(403, "forbidden", M.cannotChangeQueue);
  if (post.status === "waiting_approval") return failure(409, "needs_approval", M.needsApprovalFirst);
  if (post.status === "publishing") return failure(409, "being_sent", M.beingSent);
  if (post.status !== "queued" && post.status !== "missed")
    return failure(409, "not_reschedulable", M.notReschedulable);
  const now = publishClock(deps);
  const changed = await db
    .update(socialPosts)
    .set({ status: "queued", scheduledAt: now, updatedAt: now })
    .where(and(eq(socialPosts.id, id), eq(socialPosts.status, post.status)))
    .returning({ id: socialPosts.id });
  if (changed.length === 0) return failure(409, "changed", M.changedMeanwhile);
  await activateDeliveries(deps, id, now);
  await record(db, {
    ...actorOf(session, options.ip),
    action: "social.publish_now",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(post.mainText),
    details: { accounts: found.deliveries.length, at: now.toISOString(), fromQueue: true },
  });
  return { ok: true };
}

/** Takes a waiting, queued or missed post out of the queue and back to drafts, where it can be edited. */
export async function toDrafts(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: Common = {},
): Promise<{ ok: true } | Failure> {
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post } = found;
  if (!mayManage(session, post)) return failure(403, "forbidden", M.cannotChangeQueue);
  if (post.status === "publishing") return failure(409, "being_sent", M.beingSentToDrafts);
  if (post.status !== "queued" && post.status !== "waiting_approval" && post.status !== "missed")
    return failure(409, "not_reschedulable", M.notReschedulable);
  const now = publishClock(deps);
  const changed = await db
    .update(socialPosts)
    .set({ status: "draft", scheduledAt: null, approvedBy: null, reviewNote: null, updatedAt: now })
    .where(and(eq(socialPosts.id, id), eq(socialPosts.status, post.status)))
    .returning({ id: socialPosts.id });
  if (changed.length === 0) return failure(409, "changed", M.changedMeanwhile);
  await db
    .update(socialDeliveries)
    .set({
      status: "pending",
      nextAttemptAt: null,
      attempts: 0,
      errorKind: null,
      lastError: null,
      updatedAt: now,
    })
    .where(eq(socialDeliveries.socialPostId, id));
  await record(db, {
    ...actorOf(session, options.ip),
    action: "social.back_to_drafts",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(post.mainText),
    details: { from: post.status },
  });
  if (post.authorId && post.authorId !== session.member.id)
    await notify(db, {
      memberId: post.authorId,
      kind: "social.back_to_drafts",
      message: M.backToDraftsNotice(post.mainText, session.member.name || session.member.email),
      link: `/compose?post=${id}`,
    });
  return { ok: true };
}
