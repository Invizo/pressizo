"use client";

import { Button, Field, Textarea } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useEditorWords } from "./editor-words";

type Props = {
  postId: string;
  csrfToken: string;
  status: "hidden" | "in_review" | "scheduled" | "visible" | "failed";
  reviewNote: string | null;
  /** The post's updatedAt on this page. */
  read: string;
  canWrite: boolean;
  /** The member wrote or may change the post, and it is locked for them until they take it back. */
  canTakeBack: boolean;
  canPublish: boolean;
  /** Stores the editor's unsaved text first; false when that failed. */
  beforeSend: () => Promise<boolean>;
  /** Something is missing and the page says so. */
  blocked: boolean;
  /** Sending for review commits the post: whether it passes the site's checks. If not, the page names what is missing. */
  check: () => boolean;
  /** The editor's text was committed by sending it for review. */
  onCommitted: () => void;
};

type Kind = "send" | "approve" | "back" | "take";
type Note = { tone: "ok" | "error"; text: string };

/** Sending a post for review, taking it back to change it, and a reviewer's choice: approve, or send back with a note. */
export function ReviewPanel({
  postId,
  csrfToken,
  status,
  reviewNote,
  read,
  canWrite,
  canTakeBack,
  canPublish,
  beforeSend,
  blocked,
  check,
  onCommitted,
}: Props) {
  const t = useEditorWords();
  const router = useRouter();
  const [busy, setBusy] = useState<Kind | null>(null);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<Note | null>(null);

  async function call(kind: Kind) {
    setBusy(kind);
    setResult(null);
    if (kind === "send" && !(await beforeSend())) {
      setBusy(null);
      setResult({ tone: "error", text: "The draft could not be stored first. Try again." });
      return;
    }
    const path = { send: "send-for-review", approve: "approve", back: "send-back", take: "take-back" }[kind];
    const body = { send: {}, approve: { read }, back: { note }, take: {} }[kind];
    try {
      const res = await fetch(`/api/posts/${postId}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { message?: string; emailed?: boolean | null };
      if (res.ok && kind === "take") {
        // A reviewer may have changed the text while it was locked here, so the editor starts from what is stored now.
        window.location.reload();
        return;
      }
      if (res.ok) {
        const text =
          kind === "send"
            ? data.emailed === false
              ? t.reviewSentNoMail
              : t.reviewSent
            : kind === "approve"
              ? data.emailed === false
                ? t.reviewApprovedNoMail
                : t.reviewApproved
              : data.emailed === false
                ? t.reviewSentBackNoMail
                : t.reviewSentBack;
        setResult({ tone: "ok", text });
        setNote("");
        if (kind === "send") onCommitted();
        router.refresh();
      } else {
        setResult({ tone: "error", text: data.message ?? "The Studio could not do that." });
      }
    } catch {
      setResult({ tone: "error", text: "The Studio could not be reached. Nothing was changed." });
    }
    setBusy(null);
  }

  const showSend = canWrite && (status === "hidden" || status === "failed");
  const showDecision = status === "in_review" && canPublish;
  const waiting = status === "in_review" && !canPublish;
  if (!showSend && !showDecision && !waiting && !reviewNote && !result) return null;

  return (
    <section
      aria-labelledby="review-title"
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
      data-testid="review"
    >
      <h2 id="review-title" className="text-md font-strong">
        {t.reviewTitle}
      </h2>
      {reviewNote && status === "hidden" ? (
        <div role="note" className="grid gap-1 rounded-md border-2 border-warn p-3" data-testid="review-note">
          <p className="text-sm font-medium">{t.reviewNoteBanner}</p>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{reviewNote}</p>
          <p className="text-sm text-text-2">{t.reviewNoteFrom}</p>
        </div>
      ) : null}
      {waiting ? (
        <p>
          {t.reviewWaiting} {t.reviewWaitingAuthor}
        </p>
      ) : null}
      {canTakeBack ? (
        <div className="grid gap-2">
          <p className="text-sm text-text-2">{t.reviewTakeBackHelp}</p>
          <div>
            <Button type="button" disabled={busy !== null} onClick={() => void call("take")}>
              {busy === "take" ? t.reviewTakingBack : t.reviewTakeBack}
            </Button>
          </div>
        </div>
      ) : null}
      {showSend ? (
        <div className="grid gap-2">
          <p className="text-sm text-text-2">{t.reviewSendHelp}</p>
          <div>
            <Button
              type="button"
              variant="primary"
              disabled={busy !== null}
              aria-disabled={blocked || undefined}
              onClick={() => check() && void call("send")}
            >
              {busy === "send" ? t.reviewSending : t.reviewSend}
            </Button>
          </div>
        </div>
      ) : null}
      {showDecision ? (
        <div className="grid gap-3">
          <p>{t.reviewWaiting}</p>
          <div className="grid gap-2">
            <p className="text-sm text-text-2">{t.reviewApproveHelp}</p>
            <div>
              <Button
                type="button"
                variant="primary"
                disabled={busy !== null}
                onClick={() => void call("approve")}
              >
                {busy === "approve" ? t.reviewApproving : t.reviewApprove}
              </Button>
            </div>
          </div>
          <Field id="review-note" label={t.reviewNoteLabel} help={t.reviewNoteHelp}>
            <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div>
            <Button
              type="button"
              disabled={busy !== null || note.trim() === ""}
              onClick={() => void call("back")}
            >
              {busy === "back" ? t.reviewSendBackBusy : t.reviewSendBack}
            </Button>
          </div>
        </div>
      ) : null}
      {result ? (
        <p
          role={result.tone === "error" ? "alert" : "status"}
          className={result.tone === "error" ? "text-crit" : "text-ok"}
          data-testid="review-result"
        >
          {result.text}
        </p>
      ) : null}
    </section>
  );
}
