import { createHash } from "node:crypto";
import { record } from "@studio/core/activity/record";
import { shortLabel } from "@studio/core/activity/short-label";
import { hmac, randomToken } from "@studio/core/auth/hash";
import {
  postShareAnswers,
  postShares,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { mediaByIds, type MediaRow } from "@studio/core/media/service";
import { notify } from "@studio/core/notifications/notify";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { and, asc, count, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { NetworkId } from "../media-limits";
import { PUBLISH_MESSAGES as M } from "./messages";
import { loadVisiblePost, type SocialPostRow } from "./posts";
import { failure, nowOf, type Failure, type PublishDeps } from "./types";

/** How long a page for a client can stay open. */
export const SHARE_DAYS = [7, 30, 90] as const;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_NAME = 80;
export const MAX_NOTE = 2000;
/** Answers one page takes. A client who has more to say than that writes a mail. */
const MAX_ANSWERS = 50;
const DAY_MS = 86_400_000;

/** The Studio's secret, which the address of a page is hashed with. */
export type ShareSecret = { secret: string };

const hashOf = ({ secret }: ShareSecret, token: string) => hmac(secret, "post-share", token);

/** What the post says, without its state: scheduling a post does not make an answer about it out of date. */
const contentHash = (p: SocialPostRow): string =>
  createHash("sha256")
    .update(JSON.stringify([p.mainText, p.link, p.firstComment, p.mediaIds, p.variants]))
    .digest("hex");

const works = (now: Date) => and(isNull(postShares.endedAt), gt(postShares.expiresAt, now));

const actorOf = (session: GuardSession, ip?: string | null) => ({
  memberId: session.member.id,
  actorEmail: session.member.email,
  actorName: session.member.name,
  ip: ip ?? null,
});

export type ShareResult = { ok: true; token: string; expiresAt: Date } | Failure;

/** Makes the page of a post. The address is given once and kept only as a hash; an earlier page of the post ends. */
export async function sharePost(
  deps: PublishDeps & ShareSecret,
  session: GuardSession,
  postId: string,
  options: { days: number; ip?: string | null },
): Promise<ShareResult> {
  if (!SHARE_DAYS.some((d) => d === options.days)) return failure(400, "bad_days", M.shareDays);
  const found = await loadVisiblePost(deps, session, postId);
  if (!found) return failure(404, "not_found", M.notFound);
  const now = nowOf(deps);
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + options.days * DAY_MS);
  await deps.media.db.transaction(async (tx) => {
    // The post's row is locked, so two members who press at once do not leave two open pages.
    await tx.select({ id: socialPosts.id }).from(socialPosts).where(eq(socialPosts.id, postId)).for("update");
    await tx
      .update(postShares)
      .set({ endedAt: now })
      .where(and(eq(postShares.socialPostId, postId), works(now)));
    await tx.insert(postShares).values({
      socialPostId: postId,
      tokenHash: hashOf(deps, token),
      createdBy: session.member.id,
      createdAt: now,
      expiresAt,
    });
    await record(tx, {
      ...actorOf(session, options.ip),
      action: "social.shared",
      targetType: "social_post",
      targetId: postId,
      targetLabel: shortLabel(found.post.mainText),
      details: { days: options.days },
    });
  });
  return { ok: true, token, expiresAt };
}

export async function endShare(
  deps: PublishDeps,
  session: GuardSession,
  postId: string,
  options: { ip?: string | null } = {},
): Promise<{ ok: true } | Failure> {
  const found = await loadVisiblePost(deps, session, postId);
  if (!found) return failure(404, "not_found", M.notFound);
  const now = nowOf(deps);
  const ended = await deps.media.db
    .update(postShares)
    .set({ endedAt: now })
    .where(and(eq(postShares.socialPostId, postId), works(now)))
    .returning({ id: postShares.id });
  if (ended.length === 0) return failure(409, "not_shared", M.notShared);
  await record(deps.media.db, {
    ...actorOf(session, options.ip),
    action: "social.share_ended",
    targetType: "social_post",
    targetId: postId,
    targetLabel: shortLabel(found.post.mainText),
  });
  return { ok: true };
}

export type ShareAnswer = {
  id: string;
  name: string;
  good: boolean;
  note: string | null;
  createdAt: string;
  /** False when the post was changed after this answer. */
  current: boolean;
};

export type ShareState = {
  /** When the open page ends; null when there is none. */
  openUntil: string | null;
  answers: ShareAnswer[];
};

/** The answers to several posts at once, newest first. The caller has checked that the member may open them. */
export async function answersOf(
  deps: PublishDeps,
  posts: readonly SocialPostRow[],
): Promise<Map<string, ShareAnswer[]>> {
  const out = new Map<string, ShareAnswer[]>();
  if (posts.length === 0) return out;
  const hashes = new Map(posts.map((p) => [p.id, contentHash(p)]));
  const rows = await deps.media.db
    .select()
    .from(postShareAnswers)
    .where(inArray(postShareAnswers.socialPostId, [...hashes.keys()]))
    .orderBy(desc(postShareAnswers.createdAt));
  for (const r of rows)
    out.set(r.socialPostId, [
      ...(out.get(r.socialPostId) ?? []),
      {
        id: r.id,
        name: r.name,
        good: r.good,
        note: r.note,
        createdAt: r.createdAt.toISOString(),
        current: r.contentHash === hashes.get(r.socialPostId),
      },
    ]);
  return out;
}

export async function shareState(deps: PublishDeps, post: SocialPostRow): Promise<ShareState> {
  const [open] = await deps.media.db
    .select({ until: postShares.expiresAt })
    .from(postShares)
    .where(and(eq(postShares.socialPostId, post.id), works(nowOf(deps))));
  return {
    openUntil: open?.until.toISOString() ?? null,
    answers: (await answersOf(deps, [post])).get(post.id) ?? [],
  };
}

export type SharedPost = {
  shareId: string;
  post: SocialPostRow;
  accounts: { id: string; network: NetworkId; name: string; handle: string | null }[];
  media: MediaRow[];
};

/** The post behind an address, or null when the page has ended or never existed. The token is the only guard here. */
export async function sharedPost(deps: PublishDeps & ShareSecret, token: string): Promise<SharedPost | null> {
  if (!TOKEN.test(token)) return null;
  const db = deps.media.db;
  const [row] = await db
    .select({ shareId: postShares.id, post: socialPosts })
    .from(postShares)
    .innerJoin(socialPosts, eq(socialPosts.id, postShares.socialPostId))
    .where(and(eq(postShares.tokenHash, hashOf(deps, token)), works(nowOf(deps))));
  if (!row) return null;
  const accounts = await db
    .select({
      id: socialAccounts.id,
      network: socialAccounts.network,
      name: socialAccounts.name,
      handle: socialAccounts.handle,
    })
    .from(socialDeliveries)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
    .where(eq(socialDeliveries.socialPostId, row.post.id))
    .orderBy(asc(socialAccounts.network), asc(socialAccounts.name));
  const files = await mediaByIds(db, row.post.mediaIds);
  return {
    ...row,
    accounts,
    media: row.post.mediaIds.flatMap((id) => files.find((f) => f.id === id) ?? []),
  };
}

/**
 * Keeps what the client says and tells the author and the member who made the page. It is a note: the post keeps its
 * state, and only a member with the permission approves it.
 */
export async function answerShare(
  deps: PublishDeps & ShareSecret,
  token: string,
  input: { name: string; good: boolean; note: string | null },
): Promise<{ ok: true } | Failure> {
  const found = await sharedPost(deps, token);
  if (!found) return failure(404, "not_found", M.shareGone);
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME);
  const note = input.note?.trim().slice(0, MAX_NOTE) || null;
  if (!name) return failure(400, "name_needed", M.shareName);
  if (!input.good && !note) return failure(400, "note_needed", M.shareNote);
  const db = deps.media.db;
  const [before] = await db
    .select({ n: count() })
    .from(postShareAnswers)
    .where(eq(postShareAnswers.shareId, found.shareId));
  if ((before?.n ?? 0) >= MAX_ANSWERS) return failure(429, "too_many", M.shareFull);
  await db.insert(postShareAnswers).values({
    shareId: found.shareId,
    socialPostId: found.post.id,
    name,
    good: input.good,
    note,
    contentHash: contentHash(found.post),
    createdAt: nowOf(deps),
  });
  const [share] = await db
    .select({ createdBy: postShares.createdBy })
    .from(postShares)
    .where(eq(postShares.id, found.shareId));
  const people = new Set([found.post.authorId, share?.createdBy].filter((id): id is string => !!id));
  for (const memberId of people)
    await notify(db, {
      memberId,
      kind: input.good ? "social.client_good" : "social.client_change",
      message: M.clientAnswered(name, input.good, found.post.mainText, note).slice(0, 480),
      link: `/compose?post=${found.post.id}`,
    });
  return { ok: true };
}
