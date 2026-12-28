import { threadFor, type Variants } from "./compose";
import type { PostDetail } from "./posts";
import type { NetworkId } from "../media-limits";

/** What the browser may see of a post's delivery records. No credentials, no internal attempt ids. */
export type DeliveryView = {
  id: string;
  accountId: string;
  accountName: string;
  network: string;
  status: string;
  remoteId: string | null;
  remoteUrl: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  publishedAt: string | null;
  /** Seconds after the scheduled time the post went out (a worker that was down, or a retry). */
  lateBySeconds: number | null;
  errorKind: string | null;
  error: string | null;
  /** The first comment under this account's post; null when there is none. */
  comment: { status: "waiting" | "sending" | "published" | "failed"; error: string | null } | null;
  /** The rest of a thread: how many of its parts are out, the post itself counted. Null when there is none. */
  thread: {
    status: "waiting" | "sending" | "published" | "failed";
    sent: number;
    total: number;
    error: string | null;
  } | null;
  /** Clicks on the short links this account sent; null when it sent none. */
  clicks: number | null;
};

export type PostStatusView = {
  id: string;
  status: string;
  scheduledAt: string | null;
  deliveries: DeliveryView[];
};

/**
 * The rest of a thread and the first comment share one course on the delivery: while parts are missing its state is
 * the thread's, and the comment waits behind it.
 */
export function followUps(
  post: { firstComment: string | null; variants: unknown },
  d: Pick<
    PostDetail["deliveries"][number],
    "network" | "commentStatus" | "commentError" | "commentRemoteId" | "threadIds"
  >,
): Pick<DeliveryView, "comment" | "thread"> {
  if (!d.commentStatus) return { comment: null, thread: null };
  const parts = threadFor(d.network as NetworkId, post.variants as Variants).length;
  const out = d.threadIds.length >= parts;
  return {
    thread:
      parts === 0
        ? null
        : {
            status: out ? "published" : d.commentStatus,
            sent: d.threadIds.length + 1,
            total: parts + 1,
            error: out ? null : d.commentError,
          },
    comment: !post.firstComment
      ? null
      : out
        ? { status: d.commentStatus, error: d.commentError }
        : { status: "waiting", error: null },
  };
}

export function statusView(detail: PostDetail): PostStatusView {
  return {
    id: detail.post.id,
    status: detail.post.status,
    scheduledAt: detail.post.scheduledAt?.toISOString() ?? null,
    deliveries: detail.deliveries.map((d) => ({
      id: d.id,
      accountId: d.accountId,
      accountName: d.accountName,
      network: d.network,
      status: d.status,
      remoteId: d.remoteId,
      remoteUrl: d.remoteUrl,
      attempts: d.attempts,
      nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null,
      publishedAt: d.publishedAt?.toISOString() ?? null,
      lateBySeconds: d.lateBySeconds,
      errorKind: d.errorKind,
      error: d.lastError,
      ...followUps(detail.post, d),
      clicks: detail.clicks.get(d.id) ?? null,
    })),
  };
}
