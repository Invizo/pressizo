"use client";

import { ASSISTANT_LIMITS, type Attachment } from "@studio/core/assistant/types";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { assistantText as t } from "../../lib/assistant-text";
import type { Draft } from "./assistant";

const TEXT_TYPES = ".txt,.md,.csv,text/plain,text/markdown,text/csv";
const LIBRARY_TYPES = "image/jpeg,image/png,image/webp,image/gif,image/svg+xml,video/mp4";
const isText = (file: File) =>
  /\.(txt|md|csv)$/i.test(file.name) || TEXT_TYPES.split(",").includes(file.type);

type Uploaded = { media?: { id: string; kind: "image" | "video"; fileName: string }; message?: string };

/**
 * Files for the next message. An image or video goes into Files at once, so the assistant can put it in a post. A text
 * is only read here and travels with the message.
 */
export function useAttachments({
  csrfToken,
  canUpload,
  files,
  setDraft,
}: {
  csrfToken: string;
  canUpload: boolean;
  files: readonly Attachment[];
  setDraft: Dispatch<SetStateAction<Draft>>;
}) {
  const [uploading, setUploading] = useState<{ key: number; name: string }[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const count = useRef(0);
  const running = useRef(new Map<number, AbortController>());
  /** Uploaded for this message and not sent, so taking it off the message takes it out of Files again. */
  const own = useRef(new Set<string>());

  const add = (file: Attachment) => setDraft((now) => ({ ...now, files: [...now.files, file] }));

  async function upload(file: File) {
    const key = ++count.current;
    const stop = new AbortController();
    running.current.set(key, stop);
    setUploading((all) => [...all, { key, name: file.name }]);
    try {
      const res = await fetch("/api/media", {
        method: "POST",
        headers: { "x-csrf-token": csrfToken, "x-file-name": encodeURIComponent(file.name) },
        body: file,
        credentials: "same-origin",
        signal: stop.signal,
      });
      const { media, message } = (await res.json().catch(() => ({}))) as Uploaded;
      if (res.ok && media) {
        own.current.add(media.id);
        add({ kind: media.kind, id: media.id, name: media.fileName });
      } else setProblem(message ? `${file.name}: ${message}` : t.uploadFailed(file.name));
    } catch {
      if (!stop.signal.aborted) setProblem(t.uploadFailed(file.name));
    }
    running.current.delete(key);
    setUploading((all) => all.filter((u) => u.key !== key));
  }

  async function addFiles(chosen: readonly File[]) {
    setProblem(null);
    let room = ASSISTANT_LIMITS.files - files.length - running.current.size;
    let chars = files.reduce((sum, f) => sum + (f.kind === "text" ? f.text.length : 0), 0);
    for (const file of chosen) {
      if (room <= 0) return setProblem(t.tooManyFiles(ASSISTANT_LIMITS.files));
      if (isText(file)) {
        // Four bytes are the most a character takes, so a larger file need not be read.
        const text = file.size > ASSISTANT_LIMITS.fileChars * 4 ? null : (await file.text()).trim();
        if (text === "" || text?.includes("\0")) {
          setProblem(t.wrongFile(file.name));
          continue;
        }
        if (text === null || chars + text.length > ASSISTANT_LIMITS.fileChars) {
          setProblem(t.textTooLong(file.name, ASSISTANT_LIMITS.fileChars));
          continue;
        }
        chars += text.length;
        add({ kind: "text", name: file.name.slice(0, 200), text });
      } else if (!canUpload) {
        setProblem(t.textOnly(file.name));
        continue;
      } else if (!LIBRARY_TYPES.split(",").includes(file.type)) {
        setProblem(t.wrongFile(file.name));
        continue;
      } else void upload(file);
      room -= 1;
    }
  }

  return {
    canUpload,
    accept: canUpload ? `${LIBRARY_TYPES},${TEXT_TYPES}` : TEXT_TYPES,
    uploading,
    problem,
    add: (chosen: readonly File[]) => void addFiles(chosen),
    /** From the menu. In the field itself a picture is pasted like text. */
    async paste() {
      setProblem(null);
      try {
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((x) => x.startsWith("image/"));
          if (!type) continue;
          const name = `pasted-image.${type.slice(6).replace(/\+.*/, "")}`;
          return await addFiles([new File([await item.getType(type)], name, { type })]);
        }
        setProblem(t.pasteNone);
      } catch {
        setProblem(t.pasteBlocked);
      }
    },
    cancel: (key: number) => running.current.get(key)?.abort(),
    remove(index: number) {
      const file = files[index];
      setProblem(null);
      setDraft((now) => ({ ...now, files: now.files.filter((_, i) => i !== index) }));
      if (!file || file.kind === "text" || !own.current.delete(file.id)) return;
      // Files keeps it when this fails, where it can be deleted by hand.
      void fetch(`/api/media/${file.id}`, {
        method: "DELETE",
        headers: { "x-csrf-token": csrfToken },
        credentials: "same-origin",
      }).catch(() => {});
    },
    /** The message is on its way with its files. */
    sent() {
      own.current.clear();
      setProblem(null);
    },
  };
}
export type Attachments = ReturnType<typeof useAttachments>;
