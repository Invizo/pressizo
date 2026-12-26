"use client";

import { formatBytes } from "@studio/core/media/messages";
import { blogImageProblems } from "@studio/core/media/blog-rules";
import type { MediaView } from "@studio/core/media/http";
import { Button, Dialog, DialogClose, DialogContent, Field, Input } from "@studio/ui";
import { useRef, useState } from "react";
import type { SiteView } from "@studio/core/site/profile";
import { editorText as t } from "../../lib/editor-text";
import { imageAddress } from "../../lib/post-images";
import { uploadImage } from "../../lib/upload-image";

type Props = {
  site: SiteView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  app: string;
  csrfToken: string;
  images: MediaView[];
  onImagesChange: (images: MediaView[]) => void;
  /** "text" writes Markdown into the post; "cover" picks the cover image. */
  mode?: "text" | "cover";
  /** Called with the Markdown to insert, the chosen image and its description. */
  onInsert: (result: { markdown: string; image: MediaView; alt: string }) => void;
};

/** Picks an image the app's posts can use (or uploads one, shared by every app) and writes the Markdown for it. */
export function ImageDialog({
  open,
  onOpenChange,
  app,
  csrfToken,
  site,
  images,
  onImagesChange,
  mode = "text",
  onInsert,
}: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [alt, setAlt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const choose = (m: MediaView) => {
    setSelected(m.id);
    setAlt(m.description);
  };
  const chosen = images.find((m) => m.id === selected) ?? null;

  async function upload(f: File) {
    setBusy(true);
    setError("");
    const added = await uploadImage(csrfToken, f, f.name);
    if ("media" in added) {
      onImagesChange([added.media, ...images]);
      choose(added.media);
    } else setError(added.message);
    setBusy(false);
  }

  /**
   * The site takes only images that have a description in the library. One that has none gets the text written here, so
   * nobody has to go to the Files page for it. When that fails the image is used all the same, and the list of
   * problems beside the text names what is missing.
   */
  async function use(image: MediaView, text: string) {
    let used = image;
    if (!image.description.trim()) {
      setBusy(true);
      try {
        const res = await fetch(`/api/media/${image.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
          body: JSON.stringify({ description: text }),
        });
        if (res.ok) {
          used = { ...image, description: text };
          onImagesChange(images.map((m) => (m.id === image.id ? used : m)));
        }
      } catch {
        // see above
      }
      setBusy(false);
    }
    onInsert({ markdown: `![${text}](${imageAddress(site, app, used)})`, image: used, alt: text });
    setSelected(null);
    setAlt("");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={mode === "cover" ? t.coverTitle : t.imageTitle}
        description={t.imageIntro}
        footer={
          <>
            <DialogClose asChild>
              <Button type="button">{t.cancel}</Button>
            </DialogClose>
            <Button
              type="button"
              variant="primary"
              disabled={busy || !chosen || !alt.trim()}
              onClick={() => chosen && void use(chosen, alt.trim().replace(/[[\]]/g, ""))}
            >
              {mode === "cover" ? t.coverUse : t.imageInsert}
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={file}
            id="post-image-upload"
            tabIndex={-1}
            aria-hidden
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
          <Button type="button" disabled={busy} onClick={() => file.current?.click()}>
            {busy ? t.imageUploading : t.imageUpload}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-crit">
            {error}
          </p>
        ) : null}
        {images.length === 0 ? (
          <p className="text-text-2">{t.imageNone}</p>
        ) : (
          <ul className="grid max-h-64 gap-1 overflow-auto" aria-label={t.imageTitle}>
            {images.map((m) => {
              const problems = blogImageProblems(m);
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    aria-pressed={selected === m.id}
                    onClick={() => choose(m)}
                    className="grid w-full grid-cols-[56px_1fr] items-center gap-3 rounded-md border border-border p-2 text-left hover:bg-hover aria-pressed:border-2 aria-pressed:border-text touch:min-h-tap"
                  >
                    <img
                      src={m.thumbUrl ?? m.fileUrl}
                      alt=""
                      width={56}
                      height={42}
                      className="aspect-4/3 w-14 rounded-sm bg-surface-2 object-cover"
                    />
                    <span className="grid min-w-0 gap-0.5">
                      <span className="text-sm font-medium [overflow-wrap:anywhere]">
                        <span className="sr-only">{t.imagePick("")}</span>
                        {m.fileName}
                      </span>
                      <span className="text-xs text-text-2">
                        {formatBytes(m.sizeBytes)}, {m.description || t.imageNoDescription}
                      </span>
                      {problems.map((p) => (
                        <span key={p.code} className="text-xs text-crit">
                          {p.message}
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {chosen ? (
          <Field
            id="post-image-alt"
            label={mode === "cover" ? t.coverAltLabel : t.imageAlt}
            help={t.imageAltHelp}
          >
            <Input value={alt} onChange={(e) => setAlt(e.target.value)} maxLength={300} />
          </Field>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
