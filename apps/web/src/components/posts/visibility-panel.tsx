"use client";

import { goesLive } from "@studio/core/blog/site";
import type { SiteView } from "@studio/core/site/profile";
import { Badge, Button, Field, Input, buttonClasses } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useEditorWords } from "./editor-words";
import { Fold } from "./fold";
import { useReaderTime } from "../../lib/reader-time";

type Props = {
  postId: string;
  csrfToken: string;
  status: "hidden" | "in_review" | "scheduled" | "visible" | "failed";
  /** "21 Dec 2027, 09:00" in the workspace time zone, when scheduled. */
  scheduledLabel: string | null;
  lastError: string | null;
  /** The post's updatedAt on this page. */
  read: string;
  timeZone: string;
  canPublish: boolean;
  /** Stores the editor's unsaved text first; false when that failed. */
  beforeAction: () => Promise<boolean>;
  /** Something is missing and the page says so. */
  blocked: boolean;
  /** Whether the post passes the site's checks. If not, the page names what is missing. */
  check: () => boolean;
  site: SiteView | null;
  /** Where the published post is on the site; null while it is not there or the address is not known. */
  viewUrl: string | null;
  /** Said under the state: the post passes the site's checks. */
  ready: boolean;
  /** The post was saved to GitHub at least once. */
  onGithub: boolean;
  /** The connected branch, or null without a repository. */
  branch: string | null;
  /** The editor's text was committed with the change. */
  onCommitted: () => void;
  /** Stands at the end of the section. */
  children?: ReactNode;
};

type Action = "visible" | "hidden" | "schedule" | "cancel_schedule";
type Note = { tone: "ok" | "error"; text: string };

/** Publishing a post, switching it back to a draft, seeing it on the site, scheduling it, and what to do when a scheduled publish failed. */
export function VisibilityPanel({
  postId,
  csrfToken,
  status,
  scheduledLabel,
  lastError,
  read,
  timeZone,
  canPublish,
  beforeAction,
  blocked,
  check,
  site,
  viewUrl,
  ready,
  onGithub,
  branch,
  onCommitted,
  children,
}: Props) {
  const t = useEditorWords();
  const router = useRouter();
  const [busy, setBusy] = useState<Action | null>(null);
  const [at, setAt] = useState("");
  const theirTime = useReaderTime(at, timeZone);
  const [note, setNote] = useState<Note | null>(null);

  async function run(action: Action) {
    setBusy(action);
    setNote(null);
    if ((action === "visible" || action === "schedule") && !(await beforeAction())) {
      setBusy(null);
      setNote({ tone: "error", text: "The draft could not be stored first. Try again." });
      return;
    }
    try {
      const res = await fetch(`/api/posts/${postId}/visibility`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ action, at, read: status === "in_review" ? read : undefined }),
      });
      const data = (await res.json()) as { message?: string };
      if (res.ok) {
        setNote({ tone: "ok", text: data.message ?? "Done." });
        if (action !== "cancel_schedule") onCommitted();
        router.refresh();
      } else {
        setNote({ tone: "error", text: data.message ?? "The Studio could not do that." });
      }
    } catch {
      setNote({ tone: "error", text: "The Studio could not be reached. Nothing was changed." });
    }
    setBusy(null);
  }

  const disabled = busy !== null;
  const viewLink = viewUrl ? (
    <a
      href={viewUrl}
      target="_blank"
      rel="noopener"
      data-testid="view-post"
      className={buttonClasses("default")}
    >
      {t.viewPost} <span className="sr-only">{t.viewPostNewTab}</span>
    </a>
  ) : null;
  return (
    <Fold title={t.visTitle} testId="visibility" startsOpen attention={status === "failed"}>
      <div className="flex flex-wrap items-center gap-2" data-testid="visibility-state">
        {status === "failed" ? <Badge tone="crit">{t.visFailed}</Badge> : null}
        <p>
          {status === "visible"
            ? t.visVisible
            : status === "scheduled" && scheduledLabel
              ? t.visScheduled(scheduledLabel, timeZone)
              : onGithub
                ? t.visHidden
                : t.visUnsaved}
        </p>
      </div>
      {status === "failed" && lastError ? (
        <p role="alert" className="text-crit [overflow-wrap:anywhere]" data-testid="visibility-reason">
          {t.visFailedReason(lastError)}
        </p>
      ) : null}
      {/* The answer of a change just made already says when the post goes live. */}
      {(status === "visible" || status === "scheduled") && note?.tone !== "ok" ? (
        <p className="text-sm text-text-2">{goesLive(site, branch)}</p>
      ) : null}

      {ready ? (
        <p className="text-sm text-text-2" data-testid="problems-none">
          {t.problemsNone}
        </p>
      ) : null}

      {!canPublish && viewLink ? <div>{viewLink}</div> : null}
      {canPublish ? (
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            {viewLink}
            {status !== "visible" ? (
              <Button
                type="button"
                variant="primary"
                disabled={disabled}
                aria-disabled={blocked || undefined}
                onClick={() => check() && void run("visible")}
              >
                {busy === "visible"
                  ? status === "failed"
                    ? t.visRetrying
                    : t.visMaking
                  : status === "failed"
                    ? t.visRetry
                    : t.visMake}
              </Button>
            ) : (
              <Button type="button" disabled={disabled} onClick={() => void run("hidden")}>
                {busy === "hidden" ? t.visHiding : t.visHide}
              </Button>
            )}
            {status === "scheduled" ? (
              <Button type="button" disabled={disabled} onClick={() => void run("cancel_schedule")}>
                {busy === "cancel_schedule" ? t.visCancelling : t.visCancel}
              </Button>
            ) : null}
          </div>
          {status !== "visible" ? (
            <div className="flex flex-wrap items-end gap-2">
              <Field id="schedule-at" label={t.visWhen(timeZone)} help={theirTime}>
                <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
              </Field>
              <Button
                type="button"
                disabled={disabled || at === ""}
                aria-disabled={blocked || undefined}
                onClick={() => check() && void run("schedule")}
              >
                {busy === "schedule" ? t.visScheduling : t.visScheduleBtn}
              </Button>
            </div>
          ) : null}
          {blocked && status !== "visible" ? <p className="text-sm text-text-2">{t.visBlocked}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-text-2">{t.visNoPermission}</p>
      )}
      {note ? (
        <p
          role={note.tone === "error" ? "alert" : "status"}
          className={note.tone === "error" ? "text-crit" : "text-ok"}
          data-testid="visibility-result"
        >
          {note.text}
        </p>
      ) : null}
      {children}
    </Fold>
  );
}
