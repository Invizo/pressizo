"use client";

import { Button, Field, Input, PlusIcon, selectClass } from "@studio/ui";
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { Website } from "../../lib/post-websites";
import { useEditorWords } from "./editor-words";

/** Adds a category to a website. The name as it was stored, or why it was not. */
export type AddCategory = (website: string, name: string) => Promise<{ name: string } | { error: string }>;

/** The one category a post has on a website, with the form to add another below it. */
export function CategoryField({
  id,
  website,
  value,
  readOnly,
  onChange,
  onAdd,
}: {
  id: string;
  website: Website;
  value: string;
  readOnly: boolean;
  onChange: (category: string) => void;
  /** Absent for a member who may not change the list of the website. */
  onAdd?: AddCategory;
}) {
  const t = useEditorWords();
  const { categories } = website;
  const own = value && !categories.includes(value) ? value : null;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const none = categories.length === 0 && !readOnly;

  function close() {
    // The button comes back in place of the form.
    flushSync(() => {
      setAdding(false);
      setName("");
      setError(null);
    });
    button.current?.focus();
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy || !onAdd) return;
    setBusy(true);
    setError(null);
    const result = await onAdd(website.slug, name);
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      field.current?.focus();
      return;
    }
    onChange(result.name);
    setSaid(t.categoryAdded(result.name));
    close();
  }

  return (
    <div className="grid content-start gap-1">
      <Field
        id={id}
        label={t.categoryLabel}
        help={none ? (onAdd ? t.categoryNone(website.name) : t.categoryNoneAsk(website.name)) : undefined}
      >
        <select
          className={selectClass}
          value={value}
          disabled={readOnly || (categories.length === 0 && !own)}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{t.categoryEmpty}</option>
          {own ? <option value={own}>{t.categoryOwn(own)}</option> : null}
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
      </Field>
      {readOnly || !onAdd ? null : adding ? (
        <form
          onSubmit={add}
          noValidate
          className="mt-1 grid gap-2 rounded-md bg-surface-2 p-3"
          onKeyDown={(e) => {
            if (e.key !== "Escape" || busy) return;
            e.preventDefault();
            close();
          }}
        >
          <Field id={`${id}-new`} label={t.categoryNewLabel} error={error ?? undefined}>
            <Input
              ref={field}
              autoFocus
              value={name}
              readOnly={busy}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? t.categoryAdding : t.categoryAdd}
            </Button>
            <Button variant="plain" disabled={busy} onClick={close}>
              {t.cancel}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          ref={button}
          id={`${id}-add`}
          variant="plain"
          className="-ms-3 justify-self-start"
          onClick={() => {
            setSaid("");
            setAdding(true);
          }}
        >
          <PlusIcon size={16} />
          {t.categoryNew}
        </Button>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}
