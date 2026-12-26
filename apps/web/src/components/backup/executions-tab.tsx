import {
  Badge,
  type BadgeTone,
  Button,
  buttonClasses,
  Dialog,
  DialogContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  useToast,
} from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { backupText as t } from "../../lib/backup-text";
import { inSentence } from "../../lib/backup-time";
import type { ExecutionView } from "../../lib/backup-view";
import type { TabProps } from "./backup-panel";
import { send } from "./send";

const TONE: Record<ExecutionView["state"], BadgeTone> = {
  success: "ok",
  warning: "warn",
  failed: "crit",
  running: "info",
};
const linkButton =
  "inline-flex cursor-pointer items-center text-left text-link underline touch:min-h-tap touch:min-w-tap";

export function ExecutionsTab({ view, csrfToken }: TabProps) {
  const router = useRouter();
  const toast = useToast();
  const [shown, setShown] = useState<{ run: ExecutionView; part: "details" | "delete" } | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const { executions, page, pages, clean, busy } = view;

  async function cleanUp(what: "failed" | "deleted") {
    setCleaning(true);
    const answer = await send(csrfToken, "POST", "executions/clean", { what });
    setCleaning(false);
    toast.show(
      answer.ok
        ? { title: t.cleaned(Number(answer.data.removed)), tone: "success" }
        : { title: answer.message, tone: "error" },
    );
    router.refresh();
  }

  if (executions.length === 0 && page === 1)
    return (
      <div className="grid gap-1">
        <h3 className="text-md font-strong">{t.noRuns}</h3>
        <p className="text-text-2">{t.noRunsBody}</p>
      </div>
    );
  return (
    <>
      <Table label={t.tableLabel}>
        <TableHead>
          <tr>
            {[t.status, t.time, t.size, t.available].map((name) => (
              <TableHeaderCell key={name}>{name}</TableHeaderCell>
            ))}
            <TableHeaderCell>
              <span className="sr-only">{t.actions}</span>
            </TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {executions.map((run) => (
            <TableRow key={run.id}>
              <TableCell>
                <Badge tone={TONE[run.state]}>{t.state[run.state]}</Badge>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {run.state === "running" ? (
                  t.atNow
                ) : (
                  <>
                    <button
                      type="button"
                      className={linkButton}
                      aria-label={t.detailsLabel(inSentence(run.when))}
                      onClick={() => setShown({ run, part: "details" })}
                    >
                      {run.when}
                    </button>
                    <span className="block text-xs text-text-2">
                      {[run.ago, run.took && t.took(run.took)].filter(Boolean).join(", ")}
                    </span>
                  </>
                )}
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">{run.size ?? t.noSize}</TableCell>
              <TableCell className="min-w-40">{run.places.join(", ") || t.nowherePlace}</TableCell>
              <TableCell>
                <div className="flex justify-end gap-2">
                  {run.download ? (
                    <a
                      href={`/api/backup/executions/${run.id}/download`}
                      className={buttonClasses()}
                      aria-label={t.downloadLabel(inSentence(run.when))}
                    >
                      {run.download === "archive" ? t.download : t.downloadDatabase}
                    </a>
                  ) : null}
                  {run.state === "running" ? null : (
                    <Button
                      aria-label={t.deleteLabel(inSentence(run.when))}
                      disabled={busy}
                      onClick={() => setShown({ run, part: "delete" })}
                    >
                      {t.delete}
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={cleaning || clean.failed === 0} onClick={() => void cleanUp("failed")}>
          {t.cleanFailed}
        </Button>
        <Button disabled={cleaning || clean.deleted === 0} onClick={() => void cleanUp("deleted")}>
          {t.cleanDeleted}
        </Button>
        {pages > 1 ? (
          <nav aria-label={t.pages} className="ml-auto flex flex-wrap items-center gap-2">
            {page > 1 ? (
              <Link href={`?page=${page - 1}`} className={buttonClasses()}>
                {t.newer}
              </Link>
            ) : null}
            <span className="text-text-2">{t.page(page, pages)}</span>
            {page < pages ? (
              <Link href={`?page=${page + 1}`} className={buttonClasses()}>
                {t.older}
              </Link>
            ) : null}
          </nav>
        ) : null}
      </div>
      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        {shown?.part === "details" ? <Details run={shown.run} /> : null}
        {shown?.part === "delete" ? (
          <DeleteBackup
            run={shown.run}
            csrfToken={csrfToken}
            onDone={() => {
              setShown(null);
              router.refresh();
            }}
          />
        ) : null}
      </Dialog>
    </>
  );
}

function Details({ run }: { run: ExecutionView }) {
  return (
    <DialogContent size="wide" title={t.detailsTitle(inSentence(run.when))}>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr] [&_dd]:mb-1 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-text-2">
        <dt>{t.status}</dt>
        <dd>{t.state[run.state]}</dd>
        <dt>{t.trigger}</dt>
        <dd>{run.startedBy}</dd>
        {run.file ? (
          <>
            <dt>{t.file}</dt>
            <dd>{run.file}</dd>
          </>
        ) : null}
        {run.copies.map((copy) => (
          <div key={copy.name} className="contents">
            <dt>{copy.name}</dt>
            <dd>{copy.ok ? (copy.path ?? t.nowherePlace) : copy.reason}</dd>
          </div>
        ))}
      </dl>
      {run.download === "database" ? <p className="text-text-2">{t.onlyInS3}</p> : null}
      <div>
        <h3 className="mb-1 text-sm font-strong">{t.output}</h3>
        <pre
          tabIndex={0}
          aria-label={t.output}
          className="m-0 max-h-64 overflow-auto rounded-md bg-surface-2 p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]"
        >
          {run.output}
        </pre>
      </div>
    </DialogContent>
  );
}

function DeleteBackup({
  run,
  csrfToken,
  onDone,
}: {
  run: ExecutionView;
  csrfToken: string;
  onDone: () => void;
}) {
  const toast = useToast();
  const [storages, setStorages] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const kept = run.copies.filter((c) => c.ok && c.path).map((c) => c.name);
  async function remove() {
    setBusy(true);
    const answer = await send(csrfToken, "DELETE", `executions/${run.id}`, { storages });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.message);
    toast.show({ title: t.deleted, tone: "success" });
    onDone();
  }
  return (
    <DialogContent
      title={t.deleteTitle}
      footer={
        <Button variant="critical" disabled={busy} onClick={() => void remove()}>
          {t.deleteButton}
        </Button>
      }
    >
      <p>{run.state === "failed" ? t.deleteFailedBody : t.deleteBody(inSentence(run.when))}</p>
      {kept.length > 0 ? (
        <label className="flex min-h-8 cursor-pointer items-center gap-3 touch:min-h-tap">
          <input
            type="checkbox"
            checked={storages}
            onChange={(e) => setStorages(e.target.checked)}
            className="size-4 flex-none"
          />
          {t.deleteCopies(new Intl.ListFormat("en-GB").format(kept))}
        </label>
      ) : null}
      {problem ? (
        <p role="alert" className="font-medium text-crit">
          {problem}
        </p>
      ) : null}
    </DialogContent>
  );
}
