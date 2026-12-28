"use client";

import { Button, Field, Input, Textarea } from "@studio/ui";
import { useRef, useState, type FormEvent } from "react";
import { showText as t } from "../../lib/show-text";

/** What a client says about the post. It goes to the team; it approves and publishes nothing. */
export function AnswerForm({ token }: { token: string }) {
  const [name, setName] = useState("");
  const [good, setGood] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<boolean | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const thanks = useRef<HTMLParagraphElement>(null);
  const needs = {
    choice: asked && good === null,
    note: asked && good === false && !note.trim(),
    name: asked && !name.trim(),
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setAsked(true);
    setError(null);
    if (good === null || !name.trim() || (!good && !note.trim())) {
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-asked] input')?.focus(),
      );
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/show/${token}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, good, note: note.trim() || null }),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (res.ok) {
        setSent(good);
        setNote("");
        setGood(null);
        setAsked(false);
        requestAnimationFrame(() => thanks.current?.focus());
      } else setError(data.message ?? t.failed);
    } catch {
      setError(t.noNetwork);
    }
    setBusy(false);
  }

  if (sent !== null)
    return (
      <div className="grid justify-items-start gap-3">
        <p ref={thanks} tabIndex={-1} role="status" className="font-medium outline-none">
          {sent ? t.sentGood : t.sentChange}
        </p>
        <Button onClick={() => setSent(null)}>{t.sentMore}</Button>
      </div>
    );
  return (
    <form ref={form} noValidate onSubmit={(e) => void submit(e)} className="grid gap-4">
      <fieldset
        data-asked={needs.choice || undefined}
        aria-describedby={needs.choice ? "answer-need" : undefined}
      >
        <legend className="mb-1.5 text-sm font-medium">{t.choice}</legend>
        <div className="grid gap-1.5">
          {([true, false] as const).map((value) => (
            <label
              key={String(value)}
              className="flex min-h-tap cursor-pointer items-center gap-2.5 rounded-md border border-input-border px-3 hover:bg-hover has-[:checked]:border-primary has-[:checked]:bg-nav-on"
            >
              <input
                type="radio"
                name="answer"
                className="size-4"
                checked={good === value}
                onChange={() => setGood(value)}
              />
              {value ? t.good : t.change}
            </label>
          ))}
        </div>
        {needs.choice ? (
          <p id="answer-need" className="mt-1 text-xs font-medium text-crit">
            {t.needChoice}
          </p>
        ) : null}
      </fieldset>
      <Field
        id="answer-note"
        label={good === false ? t.note : t.noteOptional}
        error={needs.note ? t.needNote : undefined}
      >
        <Textarea rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Field id="answer-name" label={t.name} help={t.nameHelp} error={needs.name ? t.needName : undefined}>
        <Input autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {error ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" className="touch:min-h-tap" disabled={busy}>
        {busy ? t.sending : t.send}
      </Button>
    </form>
  );
}
