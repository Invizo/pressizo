"use client";

import { Button, CloseIcon, Dialog, DialogClose, DialogContent, DialogTrigger } from "@studio/ui";
import { useRef, useState } from "react";
import { composeText as t } from "../../lib/compose-text";
import { uploadImage } from "../../lib/upload-image";
import type { ComposeMedia } from "./composer";

type Props = {
  id: string;
  csrfToken: string;
  /** The library, newest first. */
  library: ComposeMedia[];
  /** What the post carries, in the order it is sent. */
  chosen: ComposeMedia[];
  canUpload: boolean;
  onChoose: (ids: string[]) => void;
  onUploaded: (file: ComposeMedia) => void;
};

/** The files of a post: only the chosen ones, and a button that opens the library to choose from. */
export function MediaField({ id, csrfToken, library, chosen, canUpload, onChoose, onUploaded }: Props) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const add = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);

  async function upload(files: File[]) {
    setBusy(true);
    setError("");
    const failed: string[] = [];
    for (const f of files) {
      const added = await uploadImage(csrfToken, f, f.name);
      if ("media" in added) {
        onUploaded(added.media);
        setPicked((ids) => [...ids, added.media.id]);
      } else failed.push(`${f.name}: ${added.message}`);
    }
    setError(failed.join(" "));
    setBusy(false);
  }

  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-1 text-sm font-semibold text-text">{t.mediaLegend}</legend>
      {chosen.length > 0 ? (
        <ul className="grid grid-cols-2 gap-2">
          {chosen.map((m) => (
            <li
              key={m.id}
              className="relative grid min-w-0 gap-1 rounded-md p-1.5 text-xs ring-1 ring-border"
            >
              <Thumb file={m} />
              <span className="truncate font-medium text-text">{m.fileName}</span>
              <Button
                size="icon"
                className="absolute right-2.5 top-2.5"
                aria-label={t.mediaRemove(m.fileName)}
                onClick={() => {
                  onChoose(chosen.filter((c) => c.id !== m.id).map((c) => c.id));
                  add.current?.focus();
                }}
              >
                <CloseIcon size={16} />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-text-2">{t.mediaNone}</p>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          // An upload that is under way belongs to this choice, so the dialog waits for it.
          if (busy) return;
          setOpen(next);
          setPicked(chosen.map((m) => m.id));
          setError("");
        }}
      >
        <DialogTrigger asChild>
          <Button ref={add} className="justify-self-start">
            {chosen.length > 0 ? t.mediaChange : t.mediaAdd}
          </Button>
        </DialogTrigger>
        <DialogContent
          size="wide"
          title={t.mediaTitle}
          description={t.mediaIntro}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>{t.mediaCancel}</Button>
              </DialogClose>
              <Button
                variant="primary"
                disabled={busy || (picked.length === 0 && chosen.length === 0)}
                onClick={() => {
                  onChoose(picked);
                  setOpen(false);
                }}
              >
                {t.mediaUse(picked.length)}
              </Button>
            </>
          }
        >
          {canUpload ? (
            <div>
              <input
                ref={file}
                tabIndex={-1}
                aria-hidden
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4"
                className="sr-only"
                data-testid="compose-upload"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (files.length > 0) void upload(files);
                }}
              />
              <Button disabled={busy} onClick={() => file.current?.click()}>
                {busy ? t.mediaUploading : t.mediaUpload}
              </Button>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-crit">
              {error}
            </p>
          ) : null}
          {library.length === 0 ? (
            <p className="text-text-2">{canUpload ? t.mediaEmpty : t.mediaEmptyOthers}</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label={t.mediaTitle}>
              {library.map((m) => {
                const on = picked.includes(m.id);
                return (
                  <li key={m.id} className="min-w-0">
                    <label
                      htmlFor={`${id}-${m.id}`}
                      className={`relative grid cursor-pointer gap-1 rounded-md p-1.5 text-xs has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${on ? "bg-info-bg ring-2 ring-info" : "ring-1 ring-border hover:bg-hover"}`}
                    >
                      <input
                        id={`${id}-${m.id}`}
                        type="checkbox"
                        className="absolute left-3 top-3 size-4"
                        checked={on}
                        onChange={() =>
                          setPicked((ids) => (on ? ids.filter((x) => x !== m.id) : [...ids, m.id]))
                        }
                      />
                      <Thumb file={m} />
                      <span className="truncate font-medium text-text">{m.fileName}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </fieldset>
  );
}

function Thumb({ file }: { file: ComposeMedia }) {
  return file.mimeType.startsWith("image/") ? (
    <img
      src={`/api/media/${file.id}/file?size=thumb`}
      alt=""
      width={160}
      height={80}
      loading="lazy"
      className="h-20 w-full rounded-sm bg-surface-2 object-cover"
    />
  ) : (
    <span className="grid h-20 place-items-center rounded-sm bg-surface-2 text-text-2">{t.mediaVideo}</span>
  );
}
