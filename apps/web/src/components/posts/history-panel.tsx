"use client";

import { diffLines, diffStats, type DiffLine } from "@studio/core/blog/diff";
import { Badge, Button, Dialog, DialogClose, DialogContent, DialogTrigger } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Fold } from "./fold";
import { useEditorWords } from "./editor-words";

type Revision = { sha: string; message: string; authorName: string; date: string; current: boolean };
type Props = {
  postId: string;
  csrfToken: string;
  timeZone: string;
  canWrite: boolean;
  beforeRestore: () => Promise<boolean>;
};

const MARK: Record<DiffLine["kind"], string> = { same: " ", add: "+", remove: "-" };

/** The post file's Git history: compare an older version with the file now, or restore it as a new commit. */
export function HistoryPanel({ postId, csrfToken, timeZone, canWrite, beforeRestore }: Props) {
  const t = useEditorWords();
  const router = useRouter();
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState("");
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [stale, setStale] = useState(false);
  const [comparing, setComparing] = useState<{ sha: string; when: string; lines: DiffLine[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
      new Date(iso),
    );

  async function load() {
    setState("loading");
    setError("");
    try {
      const res = await fetch(`/api/posts/${postId}/history`, { cache: "no-store" });
      const data = (await res.json()) as { revisions?: Revision[]; stale?: boolean; message?: string };
      if (!res.ok) throw new Error(data.message ?? "The history could not be loaded.");
      setRevisions(data.revisions ?? []);
      setStale(Boolean(data.stale));
      setState("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The history could not be loaded.");
      setState("error");
    }
  }

  async function compare(r: Revision) {
    setBusy(`compare:${r.sha}`);
    setNote(null);
    try {
      const res = await fetch(`/api/posts/${postId}/history/${r.sha}`, { cache: "no-store" });
      const data = (await res.json()) as { text?: string; currentText?: string; message?: string };
      if (!res.ok || data.text === undefined)
        throw new Error(data.message ?? "That version could not be read.");
      setComparing({ sha: r.sha, when: when(r.date), lines: diffLines(data.text, data.currentText ?? "") });
    } catch (e) {
      setNote({ tone: "error", text: e instanceof Error ? e.message : "That version could not be read." });
    }
    setBusy(null);
  }

  async function restore(r: Revision) {
    setBusy(`restore:${r.sha}`);
    setNote(null);
    // Unsaved typing is stored first, so it cannot be autosaved over the restored version afterwards.
    await beforeRestore();
    try {
      const res = await fetch(`/api/posts/${postId}/restore`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ sha: r.sha }),
      });
      const data = (await res.json()) as { message?: string };
      if (!res.ok) throw new Error(data.message ?? "The version could not be restored.");
      setNote({ tone: "ok", text: data.message ?? "Restored." });
      setComparing(null);
      await load();
      router.refresh();
      // The editor shows the saved text on load; reload so it picks up the restored version.
      window.setTimeout(() => window.location.reload(), 1200);
    } catch (e) {
      setNote({ tone: "error", text: e instanceof Error ? e.message : "The version could not be restored." });
    }
    setBusy(null);
  }

  const stats = comparing ? diffStats(comparing.lines) : null;
  return (
    <Fold
      title={t.histTitle}
      testId="history"
      onOpen={() => {
        if (state === "idle") void load();
      }}
    >
      <p className="text-sm text-text-2">{t.histIntro}</p>
      {state === "loading" ? <p role="status">{t.histLoading}</p> : null}
      {state === "error" ? (
        <div className="grid gap-2">
          <p role="alert" className="text-crit">
            {error}
          </p>
          <div>
            <Button type="button" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        </div>
      ) : null}
      {state === "ready" ? (
        <>
          {stale ? (
            <p role="status" className="text-sm text-warn">
              {t.histStale}
            </p>
          ) : null}
          {revisions.length === 0 ? (
            <p>{t.histEmpty}</p>
          ) : (
            <ol className="grid" data-testid="history-list">
              {revisions.map((r) => (
                <li
                  key={r.sha}
                  className="grid gap-1 border-t border-border py-3 first:border-t-0 first:pt-0"
                  data-testid="history-item"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{when(r.date)}</span>
                    {r.current ? <Badge tone="info">{t.histCurrent}</Badge> : null}
                    <span className="text-sm text-text-2">{t.histBy(r.authorName || "unknown")}</span>
                  </div>
                  <p className="text-sm [overflow-wrap:anywhere]">{r.message}</p>
                  {!r.current ? (
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" disabled={busy !== null} onClick={() => void compare(r)}>
                        {busy === `compare:${r.sha}` ? t.histComparing : t.histCompare}
                      </Button>
                      {canWrite ? (
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button type="button" disabled={busy !== null}>
                              {busy === `restore:${r.sha}` ? t.histRestoring : t.histRestore}
                            </Button>
                          </DialogTrigger>
                          <DialogContent
                            title={t.histRestoreTitle}
                            description={t.histRestoreBody(when(r.date))}
                            footer={
                              <>
                                <DialogClose asChild>
                                  <Button type="button">{t.cancel}</Button>
                                </DialogClose>
                                <DialogClose asChild>
                                  <Button type="button" variant="primary" onClick={() => void restore(r)}>
                                    {t.histRestore}
                                  </Button>
                                </DialogClose>
                              </>
                            }
                          />
                        </Dialog>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
          {canWrite && revisions.length > 1 ? (
            <p className="text-sm text-text-2">{t.histRestoreHelp}</p>
          ) : null}
        </>
      ) : null}
      {comparing && stats ? (
        <div className="grid gap-2" data-testid="history-diff">
          <h3 className="text-sm font-medium">{t.histDiffTitle(comparing.when)}</h3>
          {stats.added === 0 && stats.removed === 0 ? (
            <p>{t.histSame}</p>
          ) : (
            <p className="text-sm text-text-2">
              {t.histRemoved(stats.removed)}, {t.histAdded(stats.added)}
            </p>
          )}
          <pre
            tabIndex={0}
            aria-label={t.histDiffTitle(comparing.when)}
            className="max-h-96 overflow-auto rounded-md bg-surface-2 p-0 text-xs"
          >
            {comparing.lines.map((l, i) => (
              <span
                key={i}
                data-kind={l.kind}
                className={
                  "block whitespace-pre-wrap px-3 [overflow-wrap:anywhere] " +
                  (l.kind === "add" ? "bg-ok-bg text-ok" : l.kind === "remove" ? "bg-crit-bg text-crit" : "")
                }
              >
                <span aria-hidden="true">{MARK[l.kind]} </span>
                {l.kind !== "same" ? (
                  <span className="sr-only">{l.kind === "add" ? t.histAddMark : t.histRemoveMark}: </span>
                ) : null}
                {l.text || "\u00a0"}
              </span>
            ))}
          </pre>
          <div>
            <Button type="button" variant="plain" onClick={() => setComparing(null)}>
              {t.histHideDiff}
            </Button>
          </div>
        </div>
      ) : null}
      {note ? (
        <p
          role={note.tone === "error" ? "alert" : "status"}
          className={note.tone === "error" ? "text-crit" : "text-ok"}
          data-testid="history-result"
        >
          {note.text}
        </p>
      ) : null}
    </Fold>
  );
}
