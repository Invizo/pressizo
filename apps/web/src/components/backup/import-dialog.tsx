import type { CheckedSource } from "@studio/core/backup/import";
import {
  Button,
  buttonClasses,
  CheckIcon,
  Dialog,
  DialogContent,
  Field,
  Input,
  selectClass,
} from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { backupText as t } from "../../lib/backup-text";
import { dayAndTime, inSentence, size } from "../../lib/backup-time";
import type { TabProps } from "./backup-panel";
import { send } from "./send";

const LOOK_MS = 1_500;
type Progress = { step: number } | "done";

/** Replaces the state of the Studio with a backup: choose it, see what it is, type the word. */
export function ImportDialog({ view, csrfToken }: TabProps) {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const closed = progress === null;
  return (
    <>
      <Button disabled={view.busy} onClick={() => setOpen(true)}>
        {t.importBackup}
      </Button>
      {/* While it runs the dialog stays: the page behind it has nothing to answer. */}
      <Dialog open={open} onOpenChange={(now) => closed && setOpen(now)}>
        {!open ? null : progress ? (
          <Running
            progress={progress}
            setProgress={setProgress}
            csrfToken={csrfToken}
            onStopped={() => {
              setProgress(null);
              setOpen(false);
            }}
          />
        ) : (
          <Choose view={view} csrfToken={csrfToken} onStarted={() => setProgress({ step: -1 })} />
        )}
      </Dialog>
    </>
  );
}

function Choose({ view, csrfToken, onStarted }: TabProps & { onStarted: () => void }) {
  const [from, setFrom] = useState<"server" | "storage">("server");
  const [path, setPath] = useState("");
  const [storageId, setStorageId] = useState(view.storages[0]?.id ?? "");
  const [checked, setChecked] = useState<CheckedSource | null>(null);
  const [word, setWord] = useState("");
  const [percent, setPercent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useRef<XMLHttpRequest | null>(null);
  useEffect(() => () => upload.current?.abort(), []);

  const reset = () => {
    setChecked(null);
    setWord("");
    setProblem(null);
  };
  const take = (ok: boolean, data: { checked?: CheckedSource; message?: string }) => {
    setChecked(ok ? (data.checked ?? null) : null);
    setProblem(ok ? null : (data.message ?? t.uploadFailed));
  };
  async function check(event: React.FormEvent) {
    event.preventDefault();
    reset();
    setBusy(true);
    const answer = await send(csrfToken, "POST", "import/check", { from, path, storageId });
    setBusy(false);
    take(answer.ok, { checked: answer.data.checked as CheckedSource, message: answer.message });
  }
  /** XMLHttpRequest, because fetch does not say how much of a body has been sent. */
  function uploadFile(file: File) {
    reset();
    const request = new XMLHttpRequest();
    upload.current = request;
    request.open("POST", "/api/backup/import/file");
    request.setRequestHeader("x-csrf-token", csrfToken);
    request.setRequestHeader("content-type", "application/octet-stream");
    request.responseType = "json";
    request.upload.onprogress = (e) => setPercent(Math.floor((e.loaded / e.total) * 100));
    request.onloadend = () => {
      setPercent(null);
      take(request.status === 200, (request.response ?? {}) as { message?: string });
    };
    setPercent(0);
    request.send(file);
  }
  async function start() {
    setBusy(true);
    const answer = await send(csrfToken, "POST", "import", { ...checked!.source, word });
    setBusy(false);
    if (answer.ok) onStarted();
    else setProblem(answer.message);
  }

  const working = busy || percent !== null;
  const needsStorage = from === "storage" && view.storages.length === 0;
  return (
    <DialogContent
      size="wide"
      title={t.importBackup}
      footer={
        checked ? (
          <Button variant="critical" disabled={working || word !== "RESTORE"} onClick={() => void start()}>
            {t.restore}
          </Button>
        ) : null
      }
    >
      <fieldset className="m-0 flex flex-wrap gap-x-5 border-0 p-0">
        <legend className="mb-1 p-0 text-sm font-strong">{t.source}</legend>
        {(["server", "storage"] as const).map((value) => (
          <label key={value} className="flex min-h-8 cursor-pointer items-center gap-2 touch:min-h-tap">
            <input
              type="radio"
              name="backup-source"
              checked={from === value}
              disabled={working}
              onChange={() => {
                setFrom(value);
                setPath("");
                reset();
              }}
              className="size-4 flex-none"
            />
            {value === "server" ? t.sourceFile : t.sourceStorage}
          </label>
        ))}
      </fieldset>
      {from === "server" ? (
        <>
          <Field
            id="backup-import-file"
            label={t.upload}
            help={percent === null ? t.uploadHelp : t.uploading(percent)}
          >
            <Input
              type="file"
              accept=".gz,.dump"
              disabled={working}
              onChange={(e) => e.target.files?.[0] && uploadFile(e.target.files[0])}
            />
          </Field>
          <p className="text-text-2">{t.or}</p>
        </>
      ) : null}
      {needsStorage ? (
        <p>
          {t.noStorageForImport} <Link href="/settings/backup/storage">{t.addOne}</Link>
        </p>
      ) : (
        <form noValidate onSubmit={(e) => void check(e)} className="grid gap-3">
          {from === "storage" ? (
            <Field id="backup-import-storage" label={t.storage}>
              <select
                className={selectClass}
                value={storageId}
                onChange={(e) => {
                  setStorageId(e.target.value);
                  reset();
                }}
              >
                {view.storages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field
            id="backup-import-path"
            label={from === "server" ? t.serverPath : t.storagePath}
            help={from === "server" ? t.serverPathHelp : t.storagePathHelp}
          >
            <Input
              autoComplete="off"
              spellCheck={false}
              value={path}
              onChange={(e) => {
                setPath(e.target.value);
                reset();
              }}
            />
          </Field>
          <div>
            <Button type="submit" disabled={working || !path.trim()}>
              {busy && !checked ? t.checking : t.check}
            </Button>
          </div>
        </form>
      )}
      {problem ? (
        <p role="alert" className="font-medium text-crit [overflow-wrap:anywhere]">
          {problem}
        </p>
      ) : null}
      {checked ? (
        <>
          <div role="status" className="rounded-md bg-surface-2 p-3">
            <p className="font-strong [overflow-wrap:anywhere]">{checked.name}</p>
            <p className="text-text-2">
              {t.about(
                inSentence(dayAndTime(new Date(checked.takenAt), view.zone, new Date())),
                size(checked.bytes),
              )}{" "}
              {checked.files === null
                ? t.withoutFiles
                : checked.files === "some"
                  ? t.withFiles
                  : t.withCount(checked.files)}
            </p>
          </div>
          <p>{t.replaces}</p>
          <Field id="backup-import-word" label={t.word}>
            <Input
              autoComplete="off"
              spellCheck={false}
              value={word}
              onChange={(e) => setWord(e.target.value)}
            />
          </Field>
        </>
      ) : null}
    </DialogContent>
  );
}

function Running({
  progress,
  setProgress,
  csrfToken,
  onStopped,
}: {
  progress: Progress;
  setProgress: (p: Progress) => void;
  csrfToken: string;
  onStopped: () => void;
}) {
  const router = useRouter();
  useEffect(() => {
    let live = true;
    const look = async () => {
      const answer = await send(csrfToken, "GET", "import");
      if (!live) return;
      if (answer.status === 503)
        setProgress({ step: Math.max(0, t.steps.indexOf(String(answer.data.step))) });
      // Everybody is signed out by a restore, so this is how it says that it worked.
      if (answer.status === 401) return setProgress("done");
      const last = answer.data.import as { state?: string } | undefined;
      if (last?.state === "failed") {
        router.refresh();
        return onStopped();
      }
      timer = setTimeout(() => void look(), LOOK_MS);
    };
    let timer = setTimeout(() => void look(), LOOK_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [csrfToken, onStopped, router, setProgress]);

  if (progress === "done")
    return (
      <DialogContent
        title={t.importBackup}
        footer={
          <a href="/sign-in" className={buttonClasses("primary")}>
            {t.signIn}
          </a>
        }
      >
        <p role="status">{t.imported}</p>
      </DialogContent>
    );
  return (
    <DialogContent title={t.importBackup}>
      <ol aria-live="polite" className="m-0 grid list-none gap-2 p-0">
        {progress.step < 0 ? <li className="text-text-2">{t.waiting}</li> : null}
        {t.steps.map((text, i) => (
          <li
            key={text}
            aria-current={i === progress.step ? "step" : undefined}
            className={i === progress.step ? "font-strong" : i < progress.step ? "" : "text-text-2"}
          >
            <span
              aria-hidden="true"
              className="mr-2 inline-flex size-5 items-center justify-center align-middle"
            >
              {i < progress.step ? <CheckIcon size={16} /> : i + 1}
            </span>
            {text}
            {i < progress.step ? `: ${t.stepDone}` : i === progress.step ? `: ${t.stepNow}` : ""}
          </li>
        ))}
      </ol>
      <p className="text-text-2">{t.duringImport}</p>
    </DialogContent>
  );
}
