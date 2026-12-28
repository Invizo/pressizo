"use client";

import {
  Button,
  CloseIcon,
  Dialog,
  DialogClose,
  DialogContent,
  Field,
  FilesIcon,
  PlusIcon,
  Textarea,
  cn,
} from "@studio/ui";
import { DESCRIPTION_MAX } from "@studio/core/media/limits";
import { useId, useRef, useState, type RefObject } from "react";
import { composeText as t } from "../../lib/compose-text";
import type { ComposeMedia } from "./composer";
import { moved } from "./draft";

export const isVideo = (f: Pick<ComposeMedia, "mimeType">) => f.mimeType.startsWith("video/");

type Props = {
  /** The library, newest first. */
  library: ComposeMedia[];
  /** What the post carries, in the order it is sent. */
  chosen: ComposeMedia[];
  canUpload: boolean;
  /** Names of the files that are being sent to the Studio. */
  uploading: string[];
  errors: string[];
  /** The file input, so that a problem in a preview can open it too. */
  picker: RefObject<HTMLInputElement | null>;
  libraryOpen: boolean;
  onLibrary: (open: boolean) => void;
  onAdd: (files: File[]) => void;
  onChoose: (ids: string[]) => void;
  onRemove: (file: ComposeMedia) => void;
  /** Stores a description; answers with the reason when the Studio refuses. */
  onDescribe: (file: ComposeMedia, description: string) => Promise<string | null>;
};

/** The files of a post, in the sheet under the text: a place to drop them, then their pictures in the order they go out. */
export function PostFiles(props: Props) {
  const { library, chosen, canUpload, uploading, errors, picker, libraryOpen, onLibrary } = props;
  const { onAdd, onChoose, onRemove } = props;
  const [opened, setOpened] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragged = useRef<string | null>(null);
  const box = useRef<HTMLFieldSetElement>(null);
  const file = chosen.find((m) => m.id === opened) ?? null;
  const bare = chosen.filter((m) => !isVideo(m) && !m.description?.trim());

  return (
    <fieldset ref={box} className="grid min-w-0 gap-2 px-5 pb-4 pt-2 phone:px-4">
      <legend className="sr-only">{t.mediaLegend}</legend>
      {canUpload ? (
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept="image/jpeg,image/png,image/webp,image/gif,video/mp4"
          data-testid="compose-upload"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (files.length > 0) onAdd(files);
          }}
        />
      ) : null}
      {chosen.length === 0 ? (
        <div className="flex min-h-13 flex-wrap items-center gap-x-1 gap-y-1 rounded-md border border-dashed border-input-border py-1.5 pl-3.5 pr-1.5 text-sm text-text-2">
          {canUpload ? <span className="mr-auto py-1">{t.mediaDrop}</span> : null}
          {canUpload ? (
            <Button className="shadow-none" onClick={() => picker.current?.click()}>
              <PlusIcon size={16} />
              {t.mediaUpload}
            </Button>
          ) : null}
          <Button className="shadow-none" onClick={() => onLibrary(true)}>
            <FilesIcon size={16} />
            {t.mediaLibrary}
          </Button>
        </div>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {chosen.map((m, i) => (
            <li
              key={m.id}
              draggable
              className={cn(
                "relative size-22 rounded-md",
                over === m.id && "outline-2 outline-offset-2 outline-primary",
              )}
              onDragStart={(e) => {
                dragged.current = m.id;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", m.fileName);
              }}
              onDragOver={(e) => {
                if (!dragged.current || dragged.current === m.id) return;
                e.preventDefault();
                setOver(m.id);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                if (!dragged.current) return;
                e.preventDefault();
                e.stopPropagation();
                onChoose(
                  moved(
                    chosen.map((c) => c.id),
                    dragged.current,
                    i,
                  ),
                );
                setOver(null);
                dragged.current = null;
              }}
              onDragEnd={() => {
                dragged.current = null;
                setOver(null);
              }}
            >
              <button
                type="button"
                data-file={m.id}
                aria-label={t.mediaOpen(m.fileName, i + 1, chosen.length, isVideo(m))}
                className="block size-full overflow-hidden rounded-md bg-surface-2 text-text-2 hover:brightness-90 active:brightness-75"
                onClick={() => setOpened(m.id)}
              >
                <Thumb file={m} />
              </button>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1 left-1 rounded-sm bg-black/80 px-1.5 text-xs tabular-nums text-white"
              >
                {i + 1}
              </span>
              <button
                type="button"
                aria-label={t.mediaRemove(m.fileName)}
                className="absolute right-0 top-0 grid size-8 place-items-center rounded-md touch:size-tap touch:place-items-start touch:justify-items-end"
                onClick={() => {
                  onRemove(m);
                  // The next file takes the place, so a second press removes that one and not a stranger's button.
                  const next = chosen[i + 1] ?? chosen[i - 1];
                  requestAnimationFrame(() =>
                    box.current
                      ?.querySelector<HTMLElement>(next ? `[data-file="${next.id}"]` : "button")
                      ?.focus(),
                  );
                }}
              >
                <span className="grid size-6 place-items-center rounded-sm bg-black/80 text-white touch:m-1">
                  <CloseIcon size={14} />
                </span>
              </button>
            </li>
          ))}
          <li className="size-22">
            <button
              type="button"
              aria-label={t.mediaMore}
              title={t.mediaMore}
              className="grid size-full place-items-center rounded-md border border-dashed border-input-border text-text-2 hover:bg-hover hover:text-text active:bg-pressed"
              onClick={() => onLibrary(true)}
            >
              <PlusIcon size={20} />
            </button>
          </li>
        </ul>
      )}
      <div role="status" className="grid gap-1 text-xs text-text-2 empty:hidden">
        {uploading.map((name) => (
          <p key={name}>{t.mediaUploading(name)}</p>
        ))}
      </div>
      {errors.length > 0 ? (
        <ul role="alert" className="grid gap-1 rounded-md bg-crit-bg px-3 py-2 text-sm text-crit">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      {bare.length > 0 && canUpload ? (
        <p className="text-xs text-text-2">
          {t.mediaNoDescription(bare.length)}{" "}
          <button
            type="button"
            className="font-medium text-link underline touch:min-h-tap"
            onClick={() => setOpened(bare[0]!.id)}
          >
            {t.mediaDescribe}
          </button>
        </p>
      ) : null}

      <Library
        open={libraryOpen}
        library={library}
        chosen={chosen}
        canUpload={canUpload}
        onOpenChange={onLibrary}
        onUpload={() => {
          onLibrary(false);
          picker.current?.click();
        }}
        onChoose={onChoose}
      />
      <Dialog open={file !== null} onOpenChange={(next) => !next && setOpened(null)}>
        {file ? <FileDetails {...props} key={file.id} file={file} onClose={() => setOpened(null)} /> : null}
      </Dialog>
    </fieldset>
  );
}

/** What a member can say about one file of the post, and its place among the others. */
function FileDetails({
  file,
  chosen,
  canUpload,
  onChoose,
  onDescribe,
  onClose,
}: Props & { file: ComposeMedia; onClose: () => void }) {
  const uid = useId();
  const [text, setText] = useState(file.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const at = chosen.findIndex((m) => m.id === file.id);
  const move = (by: number) =>
    onChoose(
      moved(
        chosen.map((c) => c.id),
        file.id,
        at + by,
      ),
    );
  async function done() {
    if (text.trim() === (file.description ?? "").trim()) return onClose();
    setBusy(true);
    const refused = await onDescribe(file, text);
    setBusy(false);
    if (refused) setError(refused);
    else onClose();
  }
  return (
    <DialogContent
      size="wide"
      title={file.fileName}
      footer={
        <Button variant="primary" disabled={busy} onClick={() => void done()}>
          {t.mediaDone}
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[13rem_minmax(0,1fr)]">
        <div className="grid h-52 place-items-center overflow-hidden rounded-md bg-surface-2 text-text-2">
          {isVideo(file) ? (
            <video
              src={`/api/media/${file.id}/file`}
              controls
              preload="metadata"
              width={208}
              height={208}
              aria-label={file.fileName}
              className="size-full object-contain"
            />
          ) : (
            <img
              src={`/api/media/${file.id}/file?size=thumb`}
              alt={text}
              width={208}
              height={208}
              className="size-full object-contain"
            />
          )}
        </div>
        <div className="grid content-start gap-4">
          <Field
            id={`${uid}-alt`}
            label={t.mediaDescription}
            help={canUpload ? t.mediaDescriptionHelp : t.mediaDescriptionOthers}
            error={error ?? undefined}
          >
            <Textarea
              rows={3}
              maxLength={DESCRIPTION_MAX}
              value={text}
              readOnly={!canUpload}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          {chosen.length > 1 ? (
            <div role="group" aria-label={t.mediaOrder} className="flex flex-wrap items-center gap-2">
              <span aria-live="polite" className="mr-1 text-sm tabular-nums">
                {t.mediaOrder}: {t.mediaPlace(at + 1, chosen.length)}
              </span>
              <Button aria-disabled={at === 0} onClick={() => at > 0 && move(-1)}>
                {t.mediaEarlier}
              </Button>
              <Button
                aria-disabled={at === chosen.length - 1}
                onClick={() => at < chosen.length - 1 && move(1)}
              >
                {t.mediaLater}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </DialogContent>
  );
}

function Library({
  open,
  library,
  chosen,
  canUpload,
  onOpenChange,
  onUpload,
  onChoose,
}: {
  open: boolean;
  library: ComposeMedia[];
  chosen: ComposeMedia[];
  canUpload: boolean;
  onOpenChange: (open: boolean) => void;
  onUpload: () => void;
  onChoose: (ids: string[]) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <LibraryChoice
          library={library}
          chosen={chosen}
          canUpload={canUpload}
          onUpload={onUpload}
          onUse={(ids) => {
            onChoose(ids);
            onOpenChange(false);
          }}
        />
      ) : null}
    </Dialog>
  );
}

function LibraryChoice({
  library,
  chosen,
  canUpload,
  onUpload,
  onUse,
}: {
  library: ComposeMedia[];
  chosen: ComposeMedia[];
  canUpload: boolean;
  onUpload: () => void;
  onUse: (ids: string[]) => void;
}) {
  const uid = useId();
  const [picked, setPicked] = useState(() => chosen.map((m) => m.id));
  return (
    <DialogContent
      size="wide"
      title={t.mediaTitle}
      description={t.mediaIntro}
      footer={
        <>
          {canUpload && chosen.length > 0 ? (
            <Button className="mr-auto" onClick={onUpload}>
              <PlusIcon size={16} />
              {t.mediaUpload}
            </Button>
          ) : null}
          <DialogClose asChild>
            <Button>{t.mediaCancel}</Button>
          </DialogClose>
          <Button
            variant="primary"
            disabled={picked.length === 0 && chosen.length === 0}
            onClick={() => onUse(picked)}
          >
            {t.mediaUse(picked.length)}
          </Button>
        </>
      }
    >
      {library.length === 0 ? (
        <p className="text-text-2">{canUpload ? t.mediaEmpty : t.mediaEmptyOthers}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label={t.mediaTitle}>
          {library.map((m) => {
            const on = picked.includes(m.id);
            return (
              <li key={m.id} className="min-w-0">
                <label
                  htmlFor={`${uid}-${m.id}`}
                  className={cn(
                    "relative grid cursor-pointer gap-1 rounded-md p-1.5 text-xs has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus",
                    on ? "bg-nav-on ring-2 ring-primary" : "ring-1 ring-border hover:bg-hover",
                  )}
                >
                  <input
                    id={`${uid}-${m.id}`}
                    type="checkbox"
                    className="absolute left-3 top-3 size-4"
                    checked={on}
                    onChange={() => setPicked((ids) => (on ? ids.filter((x) => x !== m.id) : [...ids, m.id]))}
                  />
                  <span className="grid h-24 overflow-hidden rounded-sm bg-surface-2 text-text-2">
                    <Thumb file={m} />
                  </span>
                  <span className="truncate font-medium text-text">{m.fileName}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </DialogContent>
  );
}

function Thumb({ file }: { file: ComposeMedia }) {
  return isVideo(file) ? (
    <span className="grid size-full place-items-center text-xs">{t.mediaVideo}</span>
  ) : (
    <img
      src={`/api/media/${file.id}/file?size=thumb`}
      alt=""
      width={160}
      height={160}
      loading="lazy"
      draggable={false}
      className="size-full object-cover"
    />
  );
}
