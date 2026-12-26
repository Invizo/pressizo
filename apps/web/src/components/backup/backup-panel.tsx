"use client";

import { AlertIcon, Button, CheckIcon, cn, InfoIcon, useToast } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BACKUP_TABS, backupText as t, type BackupTab } from "../../lib/backup-text";
import type { BackupView, Summary } from "../../lib/backup-view";
import { ExecutionsTab } from "./executions-tab";
import { ImportDialog } from "./import-dialog";
import { RetentionTab } from "./retention-tab";
import { ScheduleTab } from "./schedule-tab";
import { send } from "./send";
import { StorageTab } from "./storage-tab";

export type TabProps = { view: BackupView; csrfToken: string };

const REFRESH_MS = 3_000;

const LOOK: Record<Summary["tone"], { className: string; Icon: typeof InfoIcon }> = {
  ok: { className: "bg-ok-bg text-ok", Icon: CheckIcon },
  warn: { className: "bg-warn-bg text-warn", Icon: AlertIcon },
  crit: { className: "bg-crit-bg text-crit", Icon: AlertIcon },
  neutral: { className: "bg-neutral-bg text-text", Icon: InfoIcon },
};

/** Settings, Backup: how the last backup went, the two actions, and one tab at a time. */
export function BackupPanel({ tab, view, csrfToken }: TabProps & { tab: BackupTab }) {
  const router = useRouter();
  const toast = useToast();
  const [starting, setStarting] = useState(false);
  const { summary, busy } = view;

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [busy, router]);

  async function backUpNow() {
    setStarting(true);
    const answer = await send(csrfToken, "POST", "run", { confirm: true });
    toast.show(
      answer.ok ? { title: t.nowStarted, tone: "success" } : { title: answer.message, tone: "error" },
    );
    if (answer.ok) router.push("/settings/backup/executions");
    router.refresh();
    setStarting(false);
  }

  const { className, Icon } = LOOK[summary.tone];
  return (
    <section aria-labelledby="backup-state" className="rounded-lg bg-surface shadow-card">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 p-4">
        <span
          className={cn("inline-flex size-9 flex-none items-center justify-center rounded-md", className)}
        >
          <Icon />
        </span>
        <div aria-live="polite" className="min-w-0 flex-1 basis-64">
          <h2 id="backup-state" className="text-md font-strong">
            {summary.title}
          </h2>
          {summary.body ? (
            <p className="max-w-[80ch] text-text-2 [overflow-wrap:anywhere]">{summary.body}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void backUpNow()} disabled={busy || starting}>
            {t.now}
          </Button>
          <ImportDialog view={view} csrfToken={csrfToken} />
        </div>
      </div>
      {view.importProblem ? (
        <p role="status" className="mx-4 mb-4 rounded-md bg-crit-bg p-3 text-crit [overflow-wrap:anywhere]">
          <strong>{t.importFailed}.</strong> {view.importProblem}
        </p>
      ) : null}
      <nav
        aria-label={t.tabsLabel}
        className="flex flex-wrap gap-1 border-y border-border bg-surface-2 px-3 py-2"
      >
        {BACKUP_TABS.map((key) => (
          <Link
            key={key}
            href={`/settings/backup/${key}`}
            scroll={false}
            aria-current={key === tab ? "page" : undefined}
            className={cn(
              "inline-flex min-h-8 items-center rounded-md px-3 text-sm font-medium no-underline touch:min-h-tap",
              key === tab
                ? "bg-surface text-text shadow-control"
                : "text-text-2 hover:bg-hover hover:text-text active:bg-pressed",
            )}
          >
            {t.tabs[key]}
          </Link>
        ))}
      </nav>
      <div className="@container grid grid-cols-1 gap-4 p-4">
        {tab === "schedule" ? <ScheduleTab view={view} csrfToken={csrfToken} /> : null}
        {tab === "storage" ? <StorageTab view={view} csrfToken={csrfToken} /> : null}
        {tab === "retention" ? <RetentionTab view={view} csrfToken={csrfToken} /> : null}
        {tab === "executions" ? <ExecutionsTab view={view} csrfToken={csrfToken} /> : null}
      </div>
    </section>
  );
}
