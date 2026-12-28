import { record } from "@studio/core/activity/record";
import { shortLabel } from "@studio/core/activity/short-label";
import { formatInZone } from "@studio/core/blog/time";
import { socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { notify } from "@studio/core/notifications/notify";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import { NETWORK_NAMES, type NetworkId } from "../media-limits";
import { approversOf } from "./approvers";
import { PUBLISH_MESSAGES as M } from "./messages";
import {
  activateDeliveries,
  checkBeforeQueue,
  loadVisiblePost,
  queueSocialPost,
  type QueueResult,
} from "./posts";
import { answersOf, type ShareAnswer } from "./share";
import { failure, nowOf, type Failure, type PublishDeps } from "./types";

const has = (session: GuardSession, permission: string) => effectivePermissions(session).includes(permission);

const actorOf = (session: GuardSession, ip?: string | null) => ({
  memberId: session.member.id,
  actorEmail: session.member.email,
  actorName: session.member.name,
  ip: ip ?? null,
});

/**
 * Schedules a draft for a time (null: as soon as possible). A member with "schedule without approval" puts it in
 * the queue; anyone else sends it for approval and the approvers are told in the Studio and by email. Nothing is sent
 * while it waits. `hold` sends it for approval whoever schedules it. A mail server that is down does not stop the request: the notice in the Studio is there.
 */
export async function scheduleSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: { at: Date | null; ip?: string | null; hold?: boolean },
): Promise<QueueResult> {
  const direct = !options.hold && has(session, "social.schedule");
  const result = await queueSocialPost(deps, session, id, { ...options, hold: !direct });
  if (!result.ok || direct) return result;
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return result;
  const accountIds = found.deliveries.map((d) => d.accountId);
  const approvers = (await approversOf(deps, accountIds)).filter((a) => a.id !== session.member.id);
  const author = session.member.name || session.member.email;
  for (const { id: memberId } of approvers)
    await notify(deps.media.db, {
      memberId,
      kind: "social.approval_needed",
      message: M.approvalNeeded(author, found.post.mainText),
      link: "/queue",
    });
  const zone = deps.timeZone ?? "UTC";
  const text = M.approvalMailBody(
    author,
    (await listAccounts(deps.accounts, null))
      .filter((a) => accountIds.includes(a.id))
      .map((a) => ({ network: NETWORK_NAMES[a.network], name: a.name })),
    found.post.scheduledAt ? `${formatInZone(found.post.scheduledAt, zone)} (${zone})` : null,
    found.post.mainText,
    found.post.firstComment,
    `${deps.accounts.appUrl.replace(/\/$/, "")}/queue`,
  );
  await Promise.allSettled(
    approvers.map((a) =>
      deps.accounts.mailer.send({ to: a.email, subject: M.approvalMailSubject(author), text }),
    ),
  );
  return result;
}

export type WaitingPost = {
  id: string;
  mainText: string;
  firstComment: string | null;
  authorName: string;
  scheduledAt: Date | null;
  createdAt: Date;
  accounts: { id: string; network: NetworkId; name: string }[];
  /** What clients said about it, newest first. */
  answers: ShareAnswer[];
};

/** The approvers' list: posts waiting for approval that the member can see, soonest first (no time last). */
export async function listWaitingApproval(deps: PublishDeps, session: GuardSession): Promise<WaitingPost[]> {
  const db = deps.media.db;
  const posts = await db
    .select()
    .from(socialPosts)
    .where(eq(socialPosts.status, "waiting_approval"))
    .orderBy(asc(socialPosts.scheduledAt), desc(socialPosts.createdAt));
  if (posts.length === 0) return [];
  const visible = new Map((await listAccounts(deps.accounts, session.member.appScope)).map((a) => [a.id, a]));
  const rows = await db
    .select({ postId: socialDeliveries.socialPostId, accountId: socialDeliveries.accountId })
    .from(socialDeliveries)
    .where(
      inArray(
        socialDeliveries.socialPostId,
        posts.map((p) => p.id),
      ),
    );
  const answers = await answersOf(deps, posts);
  const out: WaitingPost[] = [];
  for (const p of posts) {
    const accountIds = rows.filter((r) => r.postId === p.id).map((r) => r.accountId);
    const scoped = session.member.appScope !== null;
    if (scoped && (accountIds.length === 0 || accountIds.some((a) => !visible.has(a)))) continue;
    out.push({
      id: p.id,
      mainText: p.mainText,
      firstComment: p.firstComment,
      authorName: p.authorName,
      scheduledAt: p.scheduledAt,
      createdAt: p.createdAt,
      accounts: accountIds
        .map((a) => visible.get(a))
        .filter((a): a is NonNullable<typeof a> => !!a)
        .map((a) => ({ id: a.id, network: a.network, name: a.name })),
      answers: answers.get(p.id) ?? [],
    });
  }
  return out;
}

export type ApproveResult = { ok: true; status: "queued"; scheduledAt: Date } | Failure;

/**
 * Approves a waiting post into the queue. When its time has passed (or it never had one) the approver must give
 * a new time with `at`; a later `at` may also be given to move a time that is still ahead.
 */
export async function approveSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: { at?: Date | null; ip?: string | null },
): Promise<ApproveResult> {
  if (!has(session, "social.approve")) return failure(403, "forbidden", M.cannotApprove);
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post, deliveries } = found;
  if (post.status !== "waiting_approval") return failure(409, "not_waiting", M.notWaiting);
  const now = nowOf(deps);
  if (options.at && options.at.getTime() <= now.getTime()) return failure(400, "past_time", M.pastTime);
  const due = options.at ?? post.scheduledAt;
  if (!due || due.getTime() <= now.getTime()) return failure(409, "needs_new_time", M.needsNewTime);
  const problem = await checkBeforeQueue(
    deps,
    session,
    post,
    deliveries.map((d) => d.accountId),
  );
  if (problem) return problem;
  const changed = await db
    .update(socialPosts)
    .set({
      status: "queued",
      scheduledAt: due,
      approvedBy: session.member.id,
      reviewNote: null,
      updatedAt: now,
    })
    .where(and(eq(socialPosts.id, id), eq(socialPosts.status, "waiting_approval")))
    .returning({ id: socialPosts.id });
  if (changed.length === 0) return failure(409, "not_waiting", M.notWaiting);
  await activateDeliveries(deps, id, due);
  await record(db, {
    ...actorOf(session, options.ip),
    action: "social.approved",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(post.mainText),
    details: { at: due.toISOString(), retimed: options.at ? true : false },
  });
  if (post.authorId && post.authorId !== session.member.id)
    await notify(db, {
      memberId: post.authorId,
      kind: "social.approved",
      message: M.approvedNotice(post.mainText),
      link: "/queue",
    });
  return { ok: true, status: "queued", scheduledAt: due };
}

/** Returns a waiting post to drafts with the approver's note, and tells the author. */
export async function sendBackSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: { note: string; ip?: string | null },
): Promise<{ ok: true } | Failure> {
  if (!has(session, "social.approve")) return failure(403, "forbidden", M.cannotApprove);
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post } = found;
  if (post.status !== "waiting_approval") return failure(409, "not_waiting", M.notWaiting);
  const note = options.note.trim().slice(0, 1000);
  if (!note) return failure(400, "note_needed", M.noteNeeded);
  const changed = await db
    .update(socialPosts)
    .set({ status: "draft", scheduledAt: null, reviewNote: note, approvedBy: null, updatedAt: nowOf(deps) })
    .where(and(eq(socialPosts.id, id), eq(socialPosts.status, "waiting_approval")))
    .returning({ id: socialPosts.id });
  if (changed.length === 0) return failure(409, "not_waiting", M.notWaiting);
  await record(db, {
    ...actorOf(session, options.ip),
    action: "social.sent_back",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(post.mainText),
    details: { note: note.slice(0, 200) },
  });
  if (post.authorId && post.authorId !== session.member.id)
    await notify(db, {
      memberId: post.authorId,
      kind: "social.sent_back",
      message: M.sentBackNotice(post.mainText, note),
      link: `/compose?post=${id}`,
    });
  return { ok: true };
}
