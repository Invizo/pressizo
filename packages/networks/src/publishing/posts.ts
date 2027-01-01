import { record } from "@studio/core/activity/record";
import { shortLabel } from "@studio/core/activity/short-label";
import { currentRequestId } from "@studio/core/logging/context";
import { logger } from "@studio/core/logging/logger";
import { members, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { clicksOf } from "@studio/core/links/short-links";
import { mediaByIds, mediaInScope, type MediaRow } from "@studio/core/media/service";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { and, asc, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import { commentNetworks } from "../accounts/config";
import { ACCOUNT_MESSAGES } from "../accounts/messages";
import { factsFromMedia } from "../media-check";
import type { NetworkId } from "../media-limits";
import { checkComposition, cleanLink, MAX_THREAD, type ComposeCheck, type Variants } from "./compose";
import { PUBLISH_MESSAGES as M } from "./messages";
import { failure, nowOf, type Failure, type PublishDeps } from "./types";

export type SocialPostRow = typeof socialPosts.$inferSelect;
export type DeliveryRow = typeof socialDeliveries.$inferSelect;

export type PostInput = {
  mainText: string;
  link: string | null;
  mediaIds: string[];
  variants: Variants;
  accountIds: string[];
  /** Added under the post by each account whose network allows it. Left out means none. */
  firstComment?: string | null;
  /** Send the link, and addresses in the first comment, as short links that count clicks. Left out means no. */
  shortLinks?: boolean;
};

const MAX_TEXT = 70_000;
const MAX_MEDIA = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const actorOf = (session: GuardSession, ip?: string | null) => ({
  memberId: session.member.id,
  actorEmail: session.member.email,
  actorName: session.member.name,
  ip: ip ?? null,
});

/** Variants as stored: only known networks, only the fields the composer has, trimmed. */
export function cleanVariants(value: unknown): Variants {
  const out: Variants = {};
  if (!value || typeof value !== "object") return out;
  for (const network of [
    "x",
    "linkedin",
    "bluesky",
    "facebook",
    "instagram",
    "threads",
    "youtube",
  ] as const) {
    const raw = (value as Record<string, unknown>)[network];
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const v: Variants[NetworkId] = {};
    if (typeof r.text === "string" && r.text.trim() !== "") v.text = r.text.slice(0, MAX_TEXT);
    if (typeof r.title === "string" && r.title.trim() !== "") v.title = r.title.trim().slice(0, 300);
    const leaveOut = Array.isArray(r.leaveOut)
      ? [...new Set(r.leaveOut.filter((id): id is string => typeof id === "string" && UUID.test(id)))]
      : [];
    if (leaveOut.length > 0) v.leaveOut = leaveOut.slice(0, MAX_MEDIA);
    const thread = Array.isArray(r.thread)
      ? r.thread.filter((part): part is string => typeof part === "string" && part.trim() !== "")
      : [];
    // One more than allowed is kept, so the check can say that it is too many instead of dropping text in silence.
    if (thread.length > 0) v.thread = thread.slice(0, MAX_THREAD + 1).map((part) => part.slice(0, MAX_TEXT));
    if (r.privacy === "public" || r.privacy === "unlisted" || r.privacy === "private") v.privacy = r.privacy;
    if (Object.keys(v).length > 0) out[network] = v;
  }
  return out;
}

type Resolved = {
  accounts: { id: string; network: NetworkId; name: string; status: "connected" | "reconnect_needed" }[];
  media: MediaRow[];
};

/** The chosen accounts and files, each checked against what this member may reach. */
async function resolve(
  deps: PublishDeps,
  session: GuardSession,
  input: PostInput,
): Promise<Resolved | Failure> {
  const visible = await listAccounts(deps.accounts, session.member.appScope);
  const accounts = [];
  for (const id of new Set(input.accountIds)) {
    const found = visible.find((a) => a.id === id);
    if (!found) return failure(404, "account_not_found", M.accountGone);
    accounts.push({ id: found.id, network: found.network, name: found.name, status: found.status });
  }
  const ids = [...new Set(input.mediaIds)];
  if (ids.length > MAX_MEDIA) return failure(400, "too_much_media", `Attach at most ${MAX_MEDIA} files.`);
  const rows = await mediaByIds(deps.media.db, ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const media: MediaRow[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || !mediaInScope(session, row)) return failure(404, "media_not_found", M.mediaGone);
    media.push(row);
  }
  return { accounts, media };
}

/** The composer's checks, run again on the server from the stored facts of the files. */
export function checkFor(deps: PublishDeps, resolved: Resolved, input: PostInput): ComposeCheck {
  return checkComposition({
    networks: resolved.accounts.map((a) => a.network),
    mainText: input.mainText,
    link: input.link,
    variants: input.variants,
    media: resolved.media.map((m) => ({ id: m.id, ...factsFromMedia(m) })),
    firstComment: input.firstComment,
    commentNetworks: commentNetworks(deps.accounts.settings),
  });
}

/** The input as it would be stored, with its accounts and files looked up and the composer's checks run. */
async function prepare(deps: PublishDeps, session: GuardSession, input: PostInput) {
  const firstComment = input.firstComment?.trim() || null;
  if (input.mainText.length > MAX_TEXT || (firstComment?.length ?? 0) > MAX_TEXT)
    return failure(400, "too_long", "That text is far too long to post.");
  const link = cleanLink(input.link);
  if (!link.ok) return failure(400, "bad_link", M.badLink);
  const clean: PostInput = {
    ...input,
    link: link.url,
    variants: cleanVariants(input.variants),
    firstComment,
  };
  const resolved = await resolve(deps, session, clean);
  if ("ok" in resolved) return resolved;
  // A file taken off the post needs no mark that one network leaves it out.
  const files = new Set(resolved.media.map((m) => m.id));
  for (const [network, v] of Object.entries(clean.variants) as [NetworkId, Variants[NetworkId] & object][]) {
    const leaveOut = v.leaveOut?.filter((id) => files.has(id)) ?? [];
    if (leaveOut.length > 0) v.leaveOut = leaveOut;
    else delete v.leaveOut;
    if (Object.keys(v).length === 0) delete clean.variants[network];
  }
  return { ok: true, clean, resolved, check: checkFor(deps, resolved, clean) } as const;
}

/** The composer's checks for a post that is not saved: the same lookups and rules as saving it, and nothing is stored. */
export async function checkSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  input: PostInput,
): Promise<{ ok: true; check: ComposeCheck; accounts: Resolved["accounts"] } | Failure> {
  const prepared = await prepare(deps, session, input);
  return prepared.ok ? { ok: true, check: prepared.check, accounts: prepared.resolved.accounts } : prepared;
}

export type SaveResult = { ok: true; id: string; revision: string; check: ComposeCheck } | Failure;

/** Names the state of a post for `saveSocialPost`: whoever saves over another state is told instead. */
export const revisionOfPost = (post: Pick<SocialPostRow, "updatedAt">): string =>
  post.updatedAt.toISOString();

/**
 * Creates a draft, or updates one (`id`). A draft keeps its chosen accounts as `pending` delivery rows, which
 * nothing sends until the post is queued. Only drafts can be edited. With `revision` the draft must still be in that
 * state, so a page that saves by itself never overwrites a change made elsewhere.
 */
export async function saveSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  input: PostInput,
  options: { id?: string | null; revision?: string | null; ip?: string | null } = {},
): Promise<SaveResult> {
  const db = deps.media.db;
  const prepared = await prepare(deps, session, input);
  if (!prepared.ok) return prepared;
  const { clean, resolved, check } = prepared;

  const now = nowOf(deps);
  const values = {
    mainText: clean.mainText,
    link: clean.link,
    firstComment: clean.firstComment ?? null,
    shortLinks: clean.shortLinks === true,
    mediaIds: resolved.media.map((m) => m.id),
    variants: clean.variants,
  };
  const chosen = resolved.accounts.map((a) => a.id);
  if (options.id) {
    const id = options.id;
    if (!(await loadVisiblePost(deps, session, id))) return failure(404, "not_found", M.notFound);
    return db.transaction(async (tx): Promise<SaveResult> => {
      const [post] = await tx.select().from(socialPosts).where(eq(socialPosts.id, id)).for("update");
      if (!post) return failure(404, "not_found", M.notFound);
      if (post.status !== "draft") return failure(409, "not_draft", M.notDraft);
      if (options.revision && options.revision !== revisionOfPost(post))
        return failure(409, "conflict", M.changedElsewhere);
      // Later than the state before it even within one millisecond, so two states never share a revision.
      const updatedAt = new Date(Math.max(now.getTime(), post.updatedAt.getTime() + 1));
      await tx
        .update(socialPosts)
        .set({ ...values, updatedAt })
        .where(eq(socialPosts.id, id));
      await setAccounts(tx, id, chosen);
      return { ok: true, id, revision: revisionOfPost({ updatedAt }), check };
    });
  }
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(socialPosts)
      .values({
        ...values,
        updatedAt: now,
        authorId: session.member.id,
        authorName: session.member.name.trim() || session.member.email,
      })
      .returning({ id: socialPosts.id });
    await setAccounts(tx, row!.id, chosen);
    return row!.id;
  });
  await record(db, {
    ...actorOf(session, options.ip),
    action: "social.created",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(clean.mainText),
  });
  return { ok: true, id, revision: revisionOfPost({ updatedAt: now }), check };
}

type Tx = Parameters<Parameters<PublishDeps["media"]["db"]["transaction"]>[0]>[0];

/** The accounts of a draft: adds the new ones, drops those no longer chosen. Nothing was sent from its rows. */
async function setAccounts(tx: Tx, postId: string, accountIds: string[]) {
  await tx
    .delete(socialDeliveries)
    .where(
      and(
        eq(socialDeliveries.socialPostId, postId),
        accountIds.length > 0 ? notInArray(socialDeliveries.accountId, accountIds) : undefined,
      ),
    );
  if (accountIds.length > 0)
    await tx
      .insert(socialDeliveries)
      .values(accountIds.map((accountId) => ({ socialPostId: postId, accountId })))
      .onConflictDoNothing();
}

export type DuplicateResult =
  | {
      ok: true;
      id: string;
      /** What the copy goes without, because it is gone or not the member's to use. */
      missing: { accounts: string[]; files: number };
    }
  | Failure;

/**
 * Makes a new draft of the member from any post they can open, sent ones too. The time, the results, the approval and
 * what a client said stay with the original.
 */
export async function duplicateSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: { ip?: string | null } = {},
): Promise<DuplicateResult> {
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post, deliveries, media } = found;
  const usable = new Set((await listAccounts(deps.accounts, session.member.appScope)).map((a) => a.id));
  const files = new Set(media.filter((m) => mediaInScope(session, m)).map((m) => m.id));
  const mediaIds = post.mediaIds.filter((m) => files.has(m));
  const saved = await saveSocialPost(
    deps,
    session,
    {
      mainText: post.mainText,
      link: post.link,
      mediaIds,
      variants: post.variants as Variants,
      accountIds: deliveries.filter((d) => usable.has(d.accountId)).map((d) => d.accountId),
      firstComment: post.firstComment,
      shortLinks: post.shortLinks,
    },
    options,
  );
  if (!saved.ok) return saved;
  return {
    ok: true,
    id: saved.id,
    missing: {
      accounts: deliveries.filter((d) => !usable.has(d.accountId)).map((d) => d.accountName),
      files: post.mediaIds.length - mediaIds.length,
    },
  };
}

/**
 * Deletes a draft with its delivery rows, which nothing has sent yet. The delete itself asks for the status, so a
 * post that is queued at the same moment stays.
 */
export async function deleteSocialDraft(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: { ip?: string | null } = {},
): Promise<{ ok: true } | Failure> {
  const db = deps.media.db;
  if (!(await loadVisiblePost(deps, session, id))) return failure(404, "not_found", M.notFound);
  const [deleted] = await db
    .delete(socialPosts)
    .where(and(eq(socialPosts.id, id), eq(socialPosts.status, "draft")))
    .returning({ mainText: socialPosts.mainText });
  if (!deleted) return failure(409, "not_draft", M.notDraftToDelete);
  await record(db, {
    ...actorOf(session, options.ip),
    action: "social.draft_deleted",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(deleted.mainText),
  });
  return { ok: true };
}

export type PostDetail = {
  post: SocialPostRow;
  deliveries: (DeliveryRow & { network: NetworkId; accountName: string; accountHandle: string | null })[];
  media: MediaRow[];
  /** Clicks per delivery that sent short links; a delivery without any is absent. */
  clicks: Map<string, number>;
};

/** A post with its per-account records, or null when it does not exist or touches an account outside the scope. */
export async function loadVisiblePost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
): Promise<PostDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = deps.media.db;
  const [post] = await db.select().from(socialPosts).where(eq(socialPosts.id, id));
  if (!post) return null;
  const rows = await db
    .select({
      d: socialDeliveries,
      network: socialAccounts.network,
      name: socialAccounts.name,
      handle: socialAccounts.handle,
    })
    .from(socialDeliveries)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
    .where(eq(socialDeliveries.socialPostId, id))
    .orderBy(asc(socialAccounts.network), asc(socialAccounts.name));
  const scope = session.member.appScope;
  if (scope !== null) {
    // A scoped member may open a post only when every account on it is one of theirs. A post with no account yet is its author's.
    const visible = new Set((await listAccounts(deps.accounts, scope)).map((a) => a.id));
    if (
      rows.length === 0 ? post.authorId !== session.member.id : rows.some((r) => !visible.has(r.d.accountId))
    )
      return null;
  }
  return {
    post,
    deliveries: rows.map((r) => ({
      ...r.d,
      network: r.network,
      accountName: r.name,
      accountHandle: r.handle,
    })),
    media: await mediaByIds(db, post.mediaIds),
    clicks: await clicksOf(
      db,
      rows.map((r) => r.d.id),
    ),
  };
}

export type SocialPostSummary = {
  post: SocialPostRow;
  accounts: ({ id: string; network: NetworkId; name: string; apps: string[] } & Pick<
    DeliveryRow,
    "status" | "remoteUrl" | "publishedAt" | "lastError"
  >)[];
};

/**
 * Social posts the member may open, in any order. The same rule as `loadVisiblePost`: a scoped member sees a post
 * only when every account on it is one of theirs, and a post without accounts only when they wrote it.
 * Older posts may have no author name stored; those take it from the member.
 */
export async function listSocialPosts(
  deps: PublishDeps,
  session: GuardSession,
  filter: { status?: SocialPostRow["status"] | null } = {},
): Promise<SocialPostSummary[]> {
  const db = deps.media.db;
  const rows = await db
    .select({ post: socialPosts, memberName: members.name, memberEmail: members.email })
    .from(socialPosts)
    .leftJoin(members, eq(members.id, socialPosts.authorId))
    .where(filter.status ? eq(socialPosts.status, filter.status) : undefined);
  const posts = rows.map(({ post, memberName, memberEmail }) => ({
    ...post,
    authorName: post.authorName || memberName || memberEmail || "",
  }));
  const visible = new Map((await listAccounts(deps.accounts, session.member.appScope)).map((a) => [a.id, a]));
  const links = await db
    .select({
      postId: socialDeliveries.socialPostId,
      id: socialAccounts.id,
      network: socialAccounts.network,
      name: socialAccounts.name,
      status: socialDeliveries.status,
      remoteUrl: socialDeliveries.remoteUrl,
      publishedAt: socialDeliveries.publishedAt,
      lastError: socialDeliveries.lastError,
    })
    .from(socialDeliveries)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
    .orderBy(asc(socialAccounts.network), asc(socialAccounts.name));
  const accountsOf = new Map<string, typeof links>();
  for (const link of links) accountsOf.set(link.postId, [...(accountsOf.get(link.postId) ?? []), link]);
  const scoped = session.member.appScope !== null;
  return posts.flatMap((post) => {
    const accounts = accountsOf.get(post.id) ?? [];
    if (
      scoped &&
      (accounts.length === 0 ? post.authorId !== session.member.id : accounts.some((a) => !visible.has(a.id)))
    )
      return [];
    return [
      {
        post,
        accounts: accounts.map(({ postId: _post, ...account }) => ({
          ...account,
          apps: visible.get(account.id)?.apps ?? [],
        })),
      },
    ];
  });
}

export type QueueResult =
  { ok: true; status: "queued" | "waiting_approval"; scheduledAt: Date | null } | Failure;

/**
 * The checks every route into the queue shares: the accounts and files are still the member's to use, every
 * account is connected, and the composer's rules pass for the stored post. Returns the failure, or null.
 */
export async function checkBeforeQueue(
  deps: PublishDeps,
  session: GuardSession,
  post: SocialPostRow,
  accountIds: string[],
): Promise<Failure | null> {
  const input = {
    mainText: post.mainText,
    link: post.link,
    firstComment: post.firstComment,
    mediaIds: post.mediaIds,
    variants: post.variants as Variants,
    accountIds,
  };
  const resolved = await resolve(deps, session, input);
  if ("ok" in resolved) return resolved;
  for (const a of resolved.accounts)
    if (a.status !== "connected") return failure(409, "needs_reconnect", M.accountNeedsReconnect(a.name));
  const check = checkFor(deps, resolved, input);
  if (!check.ok) return { ...failure(422, "problems", M.problems), problems: check.problems };
  return null;
}

/**
 * Makes the deliveries of a post due at `due`. A delivery of an account whose queue is paused starts `paused`
 * (it is sent when the queue is resumed), everything else `pending`.
 */
export async function activateDeliveries(deps: PublishDeps, postId: string, due: Date): Promise<void> {
  const db = deps.media.db;
  const now = nowOf(deps);
  const paused = db
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(eq(socialAccounts.queuePaused, true));
  const patch = {
    nextAttemptAt: due,
    attempts: 0,
    errorKind: null,
    updatedAt: now,
    requestId: currentRequestId(),
  } as const;
  await db
    .update(socialDeliveries)
    .set({ ...patch, status: "paused", lastError: ACCOUNT_MESSAGES.queuePausedNote })
    .where(and(eq(socialDeliveries.socialPostId, postId), inArray(socialDeliveries.accountId, paused)));
  await db
    .update(socialDeliveries)
    .set({ ...patch, status: "pending", lastError: null })
    .where(and(eq(socialDeliveries.socialPostId, postId), notInArray(socialDeliveries.accountId, paused)));
}

/**
 * Hands a draft to the publisher: status `queued`, every delivery due at `at` (null means now). The same
 * checks as the composer run again from the stored post. With `hold` the post goes to `waiting_approval`
 * instead and nothing is sent until an approver moves it (approval.ts); `at` may then be null.
 */
export async function queueSocialPost(
  deps: PublishDeps,
  session: GuardSession,
  id: string,
  options: { at: Date | null; ip?: string | null; hold?: boolean },
): Promise<QueueResult> {
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, id);
  if (!found) return failure(404, "not_found", M.notFound);
  const { post, deliveries } = found;
  if (post.status !== "draft")
    return failure(
      409,
      "not_draft",
      post.status === "queued" || post.status === "waiting_approval" ? M.alreadyQueued : M.notDraft,
    );
  if (deliveries.length === 0) return failure(400, "no_accounts", M.noAccounts);
  const now = nowOf(deps);
  if (options.at && options.at.getTime() <= now.getTime()) return failure(400, "past_time", M.pastTime);
  const problem = await checkBeforeQueue(
    deps,
    session,
    post,
    deliveries.map((d) => d.accountId),
  );
  if (problem) return problem;

  const hold = options.hold === true;
  const due = options.at ?? (hold ? null : now);
  const changed = await db
    .update(socialPosts)
    .set({
      status: hold ? "waiting_approval" : "queued",
      scheduledAt: due,
      reviewNote: null,
      approvedBy: null,
      updatedAt: now,
    })
    .where(and(eq(socialPosts.id, id), eq(socialPosts.status, "draft")))
    .returning({ id: socialPosts.id });
  if (changed.length === 0) return failure(409, "not_draft", M.alreadyQueued);
  if (!hold) await activateDeliveries(deps, id, due!);
  await record(db, {
    ...actorOf(session, options.ip),
    action: hold ? "social.submitted" : options.at ? "social.scheduled" : "social.publish_now",
    targetType: "social_post",
    targetId: id,
    targetLabel: shortLabel(post.mainText),
    details: { accounts: deliveries.length, at: due ? due.toISOString() : null },
  });
  logger().info(
    {
      event: "social.queued",
      postId: id,
      accounts: deliveries.length,
      held: hold,
      at: due?.toISOString() ?? null,
    },
    "social post queued",
  );
  return {
    ok: true,
    status: hold ? "waiting_approval" : "queued",
    scheduledAt: options.at ? due : null,
  };
}

export type RetryResult = { ok: true; retried: number } | Failure;

/**
 * Sends again to the accounts that failed, and only to them. Accounts that published are not touched, so no
 * post can appear twice. `accountId` limits the retry to one account. A failure that may have reached the
 * network (a temporary error) keeps its attempt id, so the publisher looks for the post before sending.
 */
export async function retryFailedDeliveries(
  deps: PublishDeps,
  session: GuardSession,
  postId: string,
  options: { accountId?: string | null; ip?: string | null } = {},
): Promise<RetryResult> {
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, postId);
  if (!found) return failure(404, "not_found", M.notFound);
  const failed = found.deliveries.filter(
    (d) => d.status === "failed" && (!options.accountId || d.accountId === options.accountId),
  );
  if (failed.length === 0) return failure(409, "nothing_to_retry", M.nothingToRetry);
  const now = nowOf(deps);
  for (const d of failed) {
    await db
      .update(socialDeliveries)
      .set({
        status: "pending",
        attempts: 0,
        nextAttemptAt: now,
        lastError: null,
        errorKind: null,
        attemptId: d.errorKind === "temporary" ? d.attemptId : null,
        updatedAt: now,
      })
      .where(and(eq(socialDeliveries.id, d.id), eq(socialDeliveries.status, "failed")));
    await record(db, {
      ...actorOf(session, options.ip),
      action: "social.delivery_retried",
      targetType: "social_post",
      targetId: postId,
      targetLabel: `${d.network}: ${d.accountName}`,
    });
  }
  await db
    .update(socialPosts)
    .set({ status: "publishing", updatedAt: now })
    .where(and(eq(socialPosts.id, postId), inArray(socialPosts.status, ["partly_failed", "failed"])));
  return { ok: true, retried: failed.length };
}

/** A member asks to send a comment that failed once more. Only the comment: the published post is not touched. */
export async function retryFailedComments(
  deps: PublishDeps,
  session: GuardSession,
  postId: string,
  options: { accountId?: string | null; ip?: string | null } = {},
): Promise<RetryResult> {
  const db = deps.media.db;
  const found = await loadVisiblePost(deps, session, postId);
  if (!found) return failure(404, "not_found", M.notFound);
  let retried = 0;
  for (const d of found.deliveries) {
    if (options.accountId && d.accountId !== options.accountId) continue;
    const [changed] = await db
      .update(socialDeliveries)
      .set({ commentStatus: "waiting", commentAttempts: 0, commentAt: nowOf(deps), commentError: null })
      .where(
        and(
          eq(socialDeliveries.id, d.id),
          eq(socialDeliveries.commentStatus, "failed"),
          isNotNull(socialDeliveries.remoteId),
        ),
      )
      .returning({ id: socialDeliveries.id });
    if (!changed) continue;
    retried++;
    await record(db, {
      ...actorOf(session, options.ip),
      action: "social.comment_retried",
      targetType: "social_post",
      targetId: postId,
      targetLabel: `${d.network}: ${d.accountName}`,
    });
  }
  return retried > 0 ? { ok: true, retried } : failure(409, "nothing_to_retry", M.noCommentToRetry);
}
