"use client";

import type { AttachmentView } from "@studio/core/assistant/types";
import { CloseIcon, cn } from "@studio/ui";
import { assistantText as t } from "../../lib/assistant-text";

const chip = "flex h-9 max-w-52 items-center rounded-md bg-neutral-bg text-xs text-text touch:h-tap";

function Remove({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={t.removeFile(name)}
      onClick={onClick}
      className="grid size-7 flex-none place-items-center rounded-md text-text-2 hover:bg-hover hover:text-text touch:size-tap"
    >
      <CloseIcon size={14} />
    </button>
  );
}

/** The files of a message: pictures as pictures, everything else by its name. */
export function AttachmentList({
  files,
  uploading = [],
  onRemove,
  onCancel,
  className,
}: {
  files: readonly AttachmentView[];
  uploading?: readonly { key: number; name: string }[];
  /** Only before the message is sent. */
  onRemove?: (index: number) => void;
  onCancel?: (key: number) => void;
  className?: string;
}) {
  if (files.length === 0 && uploading.length === 0) return null;
  return (
    <ul aria-label={t.attached} className={cn("m-0 flex list-none flex-wrap gap-1.5 p-0", className)}>
      {files.map((file, i) => {
        const remove = onRemove ? <Remove name={file.name} onClick={() => onRemove(i)} /> : null;
        if (file.kind === "text")
          return (
            <li key={i} className={cn(chip, "pl-3", remove ? "pr-1" : "pr-3")}>
              <span className="truncate">{file.name}</span>
              {remove}
            </li>
          );
        return (
          <li
            key={i}
            className={cn(chip, "gap-2", file.kind === "video" && "pl-3", remove ? "pr-1" : "pr-3")}
          >
            <a
              href={`/api/media/${file.id}/file`}
              target="_blank"
              rel="noreferrer"
              aria-label={t.openFile(file.name)}
              className="flex min-w-0 items-center gap-2 text-text no-underline hover:underline"
            >
              {file.kind === "image" ? (
                <img
                  src={`/api/media/${file.id}/file?size=thumb`}
                  alt=""
                  width={36}
                  height={36}
                  className="size-9 flex-none rounded-md bg-surface-2 object-cover touch:size-tap"
                />
              ) : null}
              <span className="truncate">{file.name}</span>
            </a>
            {remove}
          </li>
        );
      })}
      {uploading.map(({ key, name }) => (
        <li key={`u${key}`} className={cn(chip, "gap-2 pl-3 pr-1 text-text-2")}>
          <span role="status" className="truncate">
            {t.uploading} {name}
          </span>
          <Remove name={name} onClick={() => onCancel?.(key)} />
        </li>
      ))}
    </ul>
  );
}
