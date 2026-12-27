import type { PostDetail } from "./posts";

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
  /** Clicks on the short links this account sent; null when it sent none. */
  clicks: number | null;
};

export type PostStatusView = {
  id: string;
  status: string;
  scheduledAt: string | null;
  deliveries: DeliveryView[];
};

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
      comment: d.commentStatus ? { status: d.commentStatus, error: d.commentError } : null,
      clicks: detail.clicks.get(d.id) ?? null,
    })),
  };
}
