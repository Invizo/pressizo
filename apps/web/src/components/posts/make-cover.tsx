"use client";

import { AI_PROVIDERS, IMAGE_PROVIDER_IDS } from "@studio/core/ai/catalogue";
import { composeCoverPrompt, COVER_LIMITS, coverHasSubject } from "@studio/core/ai/cover-prompt";
import type { CoverProvider } from "@studio/core/ai/settings";
import type { MediaView } from "@studio/core/media/http";
import {
  Button,
  buttonClasses,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Input,
  Textarea,
} from "@studio/ui";
import { useEffect, useRef, useState } from "react";
import { aiCoverText as t, aiText } from "../../lib/ai-text";
import { editorText } from "../../lib/editor-text";
import { uploadImage } from "../../lib/upload-image";

type Step =
  | { at: "review" }
  | { at: "making" }
  | { at: "result"; picture: Blob; url: string }
  | { at: "failed"; message: string };

type Props = {
  csrfToken: string;
  app: string;
  /** What the post says about itself now. It is part of what is sent. */
  title: string;
  description: string;
  /** The end of the post's address, for the file's name. */
  slug: string;
  /** Where pictures come from for this person, or null when no key they can use makes one. */
  from: CoverProvider | null;
  /** It is the team's key. */
  team: boolean;
  mayConnect: boolean;
  /** Called with the picture once it is a file in the library, and what it shows. */
  onUse: (image: MediaView, alt: string) => void;
};

/**
 * "Make with AI" beside the cover's other buttons. The person sees what is sent before it is sent, and the picture
 * before it is kept: it becomes a file, and the post's cover, only when they press Use as cover.
 */
export function MakeCover({
  csrfToken,
  app,
  title,
  description,
  slug,
  from,
  team,
  mayConnect,
  onUse,
}: Props) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ at: "review" });
  const [wish, setWish] = useState("");
  const [alt, setAlt] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const abort = useRef<AbortController | null>(null);
  const news = useRef<HTMLParagraphElement | null>(null);

  // The button that was pressed goes with its step, so the focus moves to what came instead.
  useEffect(() => {
    if (step.at !== "review") news.current?.focus();
    return step.at === "result" ? () => URL.revokeObjectURL(step.url) : undefined;
  }, [step]);

  const input = {
    title: title.slice(0, COVER_LIMITS.titleChars),
    description: description.slice(0, COVER_LIMITS.descriptionChars),
    instruction: wish,
  };

  function toggle(next: boolean) {
    if (saving) return;
    abort.current?.abort();
    setStep({ at: "review" });
    setAlt("");
    setSaveError("");
    setOpen(next);
  }

  async function make() {
    if (!from) return;
    setStep({ at: "making" });
    setAlt("");
    setSaveError("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await fetch("/api/ai/cover", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ ...input, app, provider: from.provider }),
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (res.ok) {
        const picture = await res.blob();
        if (!controller.signal.aborted) setStep({ at: "result", picture, url: URL.createObjectURL(picture) });
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!controller.signal.aborted) setStep({ at: "failed", message: data.message ?? aiText.noNetwork });
    } catch {
      if (!controller.signal.aborted) setStep({ at: "failed", message: aiText.noNetwork });
    }
  }

  async function use(picture: Blob) {
    setSaving(true);
    setSaveError("");
    const shows = alt.trim();
    const name = `${slug || "post"}-cover.${picture.type === "image/webp" ? "webp" : "jpg"}`;
    const saved = await uploadImage(csrfToken, picture, name, shows);
    setSaving(false);
    if ("message" in saved) {
      setSaveError(saved.message);
      return;
    }
    setOpen(false);
    setStep({ at: "review" });
    onUse(saved.media, shows);
  }

  const provider = from ? AI_PROVIDERS[from.provider].name : "";
  const ready = from?.hasModel === true;

  return (
    <Dialog open={open} onOpenChange={toggle}>
      <DialogTrigger asChild>
        <Button type="button">{t.open}</Button>
      </DialogTrigger>
      <DialogContent
        title={t.title}
        description={ready && step.at === "review" ? t.intro(provider, team) : undefined}
        footer={
          <>
            {step.at === "result" ? (
              <Button type="button" disabled={saving} onClick={() => setStep({ at: "review" })}>
                {t.another}
              </Button>
            ) : (
              <DialogClose asChild>
                <Button type="button">{aiText.cancel}</Button>
              </DialogClose>
            )}
            {!ready ? (
              !mayConnect ? null : (
                <a href="/settings#ai" className={buttonClasses("primary")}>
                  {aiText.notConnectedAction}
                </a>
              )
            ) : step.at === "review" ? (
              <Button type="submit" form="make-cover" variant="primary" disabled={!coverHasSubject(input)}>
                {t.make}
              </Button>
            ) : step.at === "failed" ? (
              <Button type="button" variant="primary" onClick={() => setStep({ at: "review" })}>
                {t.back}
              </Button>
            ) : step.at === "result" ? (
              <Button
                type="button"
                variant="primary"
                disabled={saving || !alt.trim()}
                onClick={() => void use(step.picture)}
              >
                {saving ? t.saving : editorText.coverUse}
              </Button>
            ) : null}
          </>
        }
      >
        {!from ? (
          <p>
            {t.notConnected(
              IMAGE_PROVIDER_IDS.map((id) => AI_PROVIDERS[id].name),
              mayConnect,
            )}
          </p>
        ) : !ready ? (
          <p>{t.noModel(provider)}</p>
        ) : step.at === "review" ? (
          <form
            id="make-cover"
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void make();
            }}
          >
            <Field
              id="make-cover-wish"
              label={t.wish}
              help={coverHasSubject({ title, description }) ? t.wishHelp : t.wishNeeded}
            >
              <Textarea
                rows={3}
                value={wish}
                maxLength={COVER_LIMITS.instructionChars}
                onChange={(e) => setWish(e.target.value)}
              />
            </Field>
            <div className="grid gap-1">
              <p className="text-xs font-medium">{t.sent}</p>
              <pre
                data-testid="cover-sent"
                className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-hover p-2 text-xs [overflow-wrap:anywhere]"
              >
                {composeCoverPrompt(input)}
              </pre>
            </div>
          </form>
        ) : step.at === "making" ? (
          <p ref={news} tabIndex={-1} role="status">
            {t.making(provider)}
          </p>
        ) : step.at === "failed" ? (
          <p ref={news} tabIndex={-1} role="alert">
            {step.message}
          </p>
        ) : (
          <>
            <img
              src={step.url}
              alt={t.previewAlt}
              width={1600}
              height={900}
              data-testid="cover-made"
              className="aspect-video h-auto w-full rounded-md bg-surface-2 object-cover"
            />
            <p ref={news} tabIndex={-1} className="text-sm text-text-2">
              {t.check}
            </p>
            <Field
              id="make-cover-alt"
              label={editorText.coverAltLabel}
              help={editorText.imageAltHelp}
              error={saveError || undefined}
            >
              <Input value={alt} maxLength={300} onChange={(e) => setAlt(e.target.value)} />
            </Field>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
