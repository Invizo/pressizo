"use client";

import type { MediaView } from "@studio/core/media/http";
import { Button, Dialog, DialogContent, Input, LoadingState } from "@studio/ui";
import { useEffect, useRef, useState } from "react";
import { uploadImage } from "../../lib/upload-image";
import { workText } from "../../lib/work-text";
import { useWork } from "./work-context";

const t = workText.files;

/** One file of Files for a task, or a new one that then stands in Files too. */
export function FilesDialog({
  open,
  has,
  onClose,
  onChoose,
}: {
  open: boolean;
  /** Files the task has already. */
  has: readonly string[];
  onClose: () => void;
  onChoose: (id: string) => void;
}) {
  const { csrfToken, canUpload } = useWork();
  const [words, setWords] = useState("");
  const [found, setFound] = useState<MediaView[] | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    const timer = setTimeout(
      async () => {
        const res = await fetch(`/api/media?q=${encodeURIComponent(words.trim())}`).catch(() => null);
        const list = res?.ok ? ((await res.json()) as { items: MediaView[] }).items : null;
        if (stale) return;
        setProblem(list ? "" : workText.failed);
        setFound(list ?? []);
      },
      words ? 200 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, words]);

  const choose = (id: string) => {
    onChoose(id);
    onClose();
  };
  async function upload(file: File) {
    setBusy(true);
    setProblem("");
    const added = await uploadImage(csrfToken, file, file.name);
    setBusy(false);
    if ("media" in added) choose(added.media.id);
    else setProblem(added.message);
  }
  const free = found?.filter((m) => !has.includes(m.id));

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t.title}>
        <div className="flex flex-wrap gap-2">
          <Input
            type="search"
            data-first=""
            aria-label={t.find}
            placeholder={t.find}
            value={words}
            className="min-w-40 flex-1"
            onChange={(e) => setWords(e.target.value)}
          />
          {canUpload ? (
            <>
              <input
                ref={input}
                type="file"
                tabIndex={-1}
                aria-hidden
                accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml,video/mp4"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void upload(file);
                }}
              />
              <Button disabled={busy} onClick={() => input.current?.click()}>
                {busy ? t.uploading : t.upload}
              </Button>
            </>
          ) : null}
        </div>
        {problem ? (
          <p role="alert" className="text-sm text-crit">
            {problem}
          </p>
        ) : null}
        {!free ? (
          <LoadingState what={t.what} />
        ) : free.length === 0 && !problem ? (
          <p className="text-text-2">{words.trim() ? t.none : t.empty}</p>
        ) : (
          <ul aria-label={t.title} className="m-0 max-h-[50vh] list-none overflow-y-auto p-0.5">
            {free.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => choose(m.id)}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md px-1 py-1 text-left hover:bg-hover"
                >
                  {m.kind === "image" ? (
                    <img
                      src={m.thumbUrl ?? m.fileUrl}
                      alt=""
                      width={56}
                      height={42}
                      className="h-10.5 w-14 flex-none rounded-sm bg-surface-2 object-cover"
                    />
                  ) : (
                    <span aria-hidden="true" className="h-10.5 w-14 flex-none rounded-sm bg-surface-2" />
                  )}
                  <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{m.fileName}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
