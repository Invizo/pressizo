"use client";

import { formatBytes } from "@studio/core/media/messages";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Input,
  useToast,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { filesText as t } from "../../lib/files-text";

type Item = {
  key: number;
  file: File;
  state: "waiting" | "uploading" | "done" | "failed" | "cancelled";
  percent: number;
  message?: string;
};

type Outcome = "done" | "failed" | "cancelled";

let counter = 0;

/**
 * Picks or drops files and sends each one with visible progress and a cancel button. The files belong to no app, so
 * the posts of every app can use them. It closes by itself when every file is in, and stays when one failed.
 */
export function UploadDialog({ csrfToken }: { csrfToken: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const requests = useRef(new Map<number, XMLHttpRequest>());
  const input = useRef<HTMLInputElement>(null);
  const queue = useRef<Item[]>([]);
  const running = useRef(false);
  const latestDescription = useRef(description);
  latestDescription.current = description;

  const patch = (key: number, change: Partial<Item>) =>
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)));

  function send(item: Item): Promise<Outcome> {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      requests.current.set(item.key, xhr);
      xhr.open("POST", "/api/media");
      xhr.setRequestHeader("x-csrf-token", csrfToken);
      xhr.setRequestHeader("x-file-name", encodeURIComponent(item.file.name));
      if (latestDescription.current)
        xhr.setRequestHeader("x-description", encodeURIComponent(latestDescription.current));
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) patch(item.key, { percent: Math.round((e.loaded / e.total) * 100) });
      };
      xhr.onload = () => {
        requests.current.delete(item.key);
        if (xhr.status === 201) {
          patch(item.key, { state: "done", percent: 100 });
          return resolve("done");
        }
        let message: string = t.failed;
        try {
          message = (JSON.parse(xhr.responseText) as { message?: string }).message ?? message;
        } catch {
          // keep the general text
        }
        patch(item.key, { state: "failed", message });
        resolve("failed");
      };
      xhr.onerror = () => {
        requests.current.delete(item.key);
        patch(item.key, {
          state: "failed",
          message: "The Studio could not be reached. Check your connection and try again.",
        });
        resolve("failed");
      };
      xhr.onabort = () => {
        requests.current.delete(item.key);
        patch(item.key, { state: "cancelled" });
        resolve("cancelled");
      };
      patch(item.key, { state: "uploading", percent: 0 });
      xhr.send(item.file);
    });
  }

  /** Sends what waits, one file at a time, files added on the way included. */
  async function pump() {
    if (running.current) return;
    running.current = true;
    const count = { done: 0, failed: 0, cancelled: 0 };
    for (let item = queue.current.shift(); item; item = queue.current.shift()) count[await send(item)]++;
    running.current = false;
    if (count.done === 0) return;
    router.refresh();
    toast.show({ title: t.added(count.done), tone: "success" });
    if (count.failed > 0) return;
    setOpen(false);
    setItems([]);
    setDescription("");
  }

  function add(files: FileList | File[]) {
    const fresh: Item[] = Array.from(files).map((file) => ({
      key: ++counter,
      file,
      state: "waiting",
      percent: 0,
    }));
    if (fresh.length === 0) return;
    setItems((list) => [...list, ...fresh]);
    queue.current.push(...fresh);
    void pump();
  }

  function cancel(item: Item) {
    const xhr = requests.current.get(item.key);
    if (xhr) xhr.abort();
    else {
      queue.current = queue.current.filter((i) => i.key !== item.key);
      patch(item.key, { state: "cancelled" });
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    add(e.dataTransfer.files);
  }

  const busy = items.some((i) => i.state === "uploading" || i.state === "waiting");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next && !busy) setItems([]);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="primary">{t.upload}</Button>
      </DialogTrigger>
      <DialogContent
        title={t.uploadTitle}
        description={t.uploadIntro}
        footer={
          <DialogClose asChild>
            <Button>{t.close}</Button>
          </DialogClose>
        }
      >
        <Field id="upload-description" label={t.descriptionLabel} help={t.descriptionHelp}>
          <Input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          data-testid="drop-zone"
          className={`grid justify-items-center gap-2 rounded-md border border-dashed border-input-border px-3 py-5 text-center ${dragging ? "bg-pressed" : "bg-surface-2"}`}
        >
          <input
            ref={input}
            id="upload-files"
            tabIndex={-1}
            aria-hidden
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif,image/svg+xml,video/mp4"
            className="sr-only"
            onChange={(e) => {
              if (e.target.files) add(e.target.files);
              e.target.value = "";
            }}
          />
          <Button onClick={() => input.current?.click()}>{t.choose}</Button>
          <p className="text-xs text-text-2">{t.drop}</p>
        </div>
        {items.length > 0 ? (
          <ul className="grid gap-2" aria-label="Uploads">
            {items.map((i) => (
              <li key={i.key} className="grid gap-1 rounded-md bg-surface-2 p-2" data-testid="upload-row">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                    {i.file.name} <span className="text-text-2">({formatBytes(i.file.size)})</span>
                  </span>
                  {i.state === "uploading" || i.state === "waiting" ? (
                    <Button onClick={() => cancel(i)} aria-label={`${t.cancelUpload}: ${i.file.name}`}>
                      {t.cancelUpload}
                    </Button>
                  ) : null}
                </div>
                {i.state === "uploading" ? (
                  <>
                    <progress
                      value={i.percent}
                      max={100}
                      aria-label={`Upload progress for ${i.file.name}`}
                      className="h-2 w-full"
                    />
                    <p className="text-xs text-text-2">{t.uploading(i.percent)}</p>
                  </>
                ) : null}
                {i.state === "waiting" ? (
                  <p className="text-xs text-text-2">Waiting for the earlier files</p>
                ) : null}
                {i.state === "done" ? <p className="text-xs font-medium text-ok">{t.done}</p> : null}
                {i.state === "cancelled" ? <p className="text-xs text-text-2">{t.cancelled}</p> : null}
                {i.state === "failed" ? (
                  <p role="alert" className="text-xs font-medium text-crit">
                    {i.message}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
