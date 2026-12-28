"use client";

import { lateText } from "@studio/core/schedule/missed";
import { Badge, Button, EmptyState, ErrorState, LoadingState } from "@studio/ui";
import type { ShareAnswer } from "@studio/networks/publishing/share";
import type { PostStatusView } from "@studio/networks/publishing/view";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { useCallback, useEffect, useState } from "react";
import { composeText as t } from "../../lib/compose-text";
import { ClientAnswers, duplicatePost, ShareDialog } from "./share-dialog";

type Props = {
  csrfToken: string;
  canRetry: boolean;
  timeZone: string;
  postId: string;
  queued: "now" | "schedule" | "approval" | null;
  /** When the open page for a client ends, and what clients said. */
  openUntil: string | null;
  answers: ShareAnswer[];
  publicAddress: boolean;
};

const tone = (s: string) =>
  s === "published" ? "ok" : s === "failed" || s === "missed" ? "crit" : s === "paused" ? "warn" : "info";

export function PostStatus({
  postId,
  queued,
  timeZone,
  csrfToken,
  canRetry,
  openUntil,
  answers,
  publicAddress,
}: Props) {
  const [sharing, setSharing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [view, setView] = useState<PostStatusView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/social/posts/${postId}`, { credentials: "same-origin" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? t.failed);
      setView(data as PostStatusView);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t.noNetwork);
    }
  }, [postId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [load]);

  async function retry(accountId: string, what: "post" | "comment" = "post") {
    setRetrying(`${what}-${accountId}`);
    setRetryError(null);
    try {
      const res = await fetch(`/api/social/posts/${postId}/retry`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(what === "comment" ? { accountId, comment: true } : { accountId }),
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setRetryError(data.message ?? t.failed);
      else await load();
    } catch {
      setRetryError(t.noNetwork);
    }
    setRetrying(null);
  }

  async function duplicate() {
    setCopying(true);
    setRetryError(null);
    const refused = await duplicatePost(csrfToken, postId);
    if (!refused) return;
    setRetryError(refused);
    setCopying(false);
  }

  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
      new Date(iso),
    );

  if (error && !view) return <ErrorState what="the post status" reason={error} onRetry={() => void load()} />;
  if (!view) return <LoadingState what={t.loadingStatus} rows={2} />;

  return (
    <section aria-labelledby="status-h" className="grid gap-4 rounded-lg bg-surface p-4 shadow-card">
      <div>
        <h2 id="status-h" className="text-md font-strong">
          {t.statusHeading}
        </h2>
        <p className="text-sm text-text-2">
          {queued === "approval"
            ? t.queuedApproval
            : queued === "now"
              ? t.queuedNow
              : queued === "schedule" && view.scheduledAt
                ? t.queuedAt(when(view.scheduledAt))
                : t.statusIntro}
        </p>
      </div>
      {view.deliveries.length === 0 ? (
        <EmptyState
          title="No accounts on this post"
          description="Every account was removed from it. Write a new post to send."
        />
      ) : (
        <ul className="grid gap-2" aria-live="polite">
          {view.deliveries.map((d) => (
            <li
              key={d.id}
              className="grid gap-1 rounded-md bg-surface-2 p-3"
              data-testid={`delivery-${d.network}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-text">
                  {d.accountName}{" "}
                  <span className="font-normal text-text-2">{NETWORK_NAMES[d.network as NetworkId]}</span>
                </span>
                <Badge tone={tone(d.status)}>
                  {t.delivery[d.status as keyof typeof t.delivery] ?? d.status}
                </Badge>
              </div>
              {d.status === "published" && d.lateBySeconds && d.lateBySeconds >= 60 ? (
                <p className="text-xs text-text-2">{t.publishedLate(lateText(d.lateBySeconds))}</p>
              ) : null}
              {d.status === "published" && d.remoteUrl ? (
                <a
                  href={d.remoteUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="w-fit text-sm text-link underline"
                >
                  {t.viewPost}
                </a>
              ) : null}
              {d.clicks !== null ? (
                <p className="text-sm tabular-nums text-text" data-testid={`clicks-${d.network}`}>
                  {t.clicks(d.clicks)}
                </p>
              ) : null}
              {d.thread ? (
                <div className="grid gap-1" data-testid={`thread-${d.network}`}>
                  <p className={d.thread.status === "failed" ? "text-sm text-crit" : "text-sm text-text-2"}>
                    {d.thread.status === "failed"
                      ? t.threadFailed(d.thread.sent, d.thread.total, d.thread.error ?? t.failed)
                      : t.threadParts[d.thread.status](d.thread.sent, d.thread.total)}
                  </p>
                  {d.thread.status === "failed" && canRetry ? (
                    <Button
                      className="w-fit"
                      disabled={retrying !== null}
                      aria-label={t.threadRetryFor(d.accountName)}
                      onClick={() => void retry(d.accountId, "comment")}
                    >
                      {retrying === `comment-${d.accountId}` ? t.retrying : t.threadRetry}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {d.comment ? (
                <div className="grid gap-1" data-testid={`comment-${d.network}`}>
                  {d.comment.status === "failed" ? (
                    <p className="text-sm text-crit">{t.commentFailed(d.comment.error ?? t.failed)}</p>
                  ) : (
                    <p className="text-sm text-text-2">{t.comment[d.comment.status]}</p>
                  )}
                  {d.comment.status === "failed" && canRetry ? (
                    <Button
                      className="w-fit"
                      disabled={retrying !== null}
                      aria-label={t.commentRetryFor(d.accountName)}
                      onClick={() => void retry(d.accountId, "comment")}
                    >
                      {retrying === `comment-${d.accountId}` ? t.retrying : t.commentRetry}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {d.error ? (
                <p className="text-sm text-crit">{d.status === "failed" ? `Failed: ${d.error}` : d.error}</p>
              ) : null}
              {d.status === "failed" && canRetry ? (
                <div className="grid gap-1">
                  <Button
                    className="w-fit"
                    disabled={retrying !== null}
                    aria-label={t.retry(d.accountName)}
                    onClick={() => void retry(d.accountId)}
                  >
                    {retrying === `post-${d.accountId}` ? t.retrying : t.retry(d.accountName)}
                  </Button>
                  <p className="text-xs text-text-2">{t.retryHelp}</p>
                </div>
              ) : null}
              {d.status === "pending" && d.nextAttemptAt && d.attempts > 0 ? (
                <p className="text-xs text-text-2">
                  {t.attempt(d.attempts)}. {t.nextTry(when(d.nextAttemptAt))}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {retryError ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit">
          {retryError}
        </p>
      ) : null}
      <ClientAnswers answers={answers} timeZone={timeZone} />
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={copying} onClick={() => void duplicate()}>
          {copying ? t.duplicating : t.duplicate}
        </Button>
        <Button onClick={() => setSharing(true)}>{t.share.action}</Button>
        <a
          href="/compose"
          className="ml-2 inline-flex min-h-8 items-center text-sm text-link underline touch:min-h-tap"
        >
          {t.newPost}
        </a>
      </div>
      <ShareDialog
        open={sharing}
        onOpenChange={setSharing}
        csrfToken={csrfToken}
        post={async () => postId}
        openUntil={openUntil}
        timeZone={timeZone}
        publicAddress={publicAddress}
      />
    </section>
  );
}
