"use client";

import type { Editor } from "@tiptap/core";
import { LINK_OPTIONS, type LinkOptions } from "@studio/core/blog/link-options";
import { Button, Input, cn } from "@studio/ui";
import { useEffect, useId, useRef, useState } from "react";
import { editorText as t } from "../../lib/editor-text";

const SAFE_LINK = /^(https?:\/\/|mailto:)\S+$/i;

/**
 * Asks for the address of a link and puts it on the selected text. Rendered while the panel is open. `options` also
 * offers how the link opens and what search engines hear of it, for a text whose links can hold that.
 */
export function LinkPanel({
  editor,
  onClose,
  options = false,
}: {
  editor: Editor;
  onClose: () => void;
  options?: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(
    () => (editor.getAttributes("link").href as string | undefined) ?? "https://",
  );
  const [chosen, setChosen] = useState<Partial<LinkOptions>>(() => {
    if (!options) return {};
    const now = editor.getAttributes("link") as Partial<LinkOptions>;
    return Object.fromEntries(LINK_OPTIONS.map((o) => [o, now[o] === true]));
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function apply() {
    const href = value.trim();
    if (!SAFE_LINK.test(href)) {
      setError(t.rich.linkInvalid);
      return;
    }
    const attrs = { href, ...chosen };
    const chain = editor.chain().focus().extendMarkRange("link");
    // With nothing selected there is no text to carry the link, so the address becomes the text.
    if (editor.state.selection.empty && !editor.isActive("link"))
      chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs }] }).run();
    else chain.setLink(attrs).run();
    onClose();
  }

  const problem = error ? (
    <p id={`${id}-error`} role="alert" className="w-full text-sm text-crit">
      {error}
    </p>
  ) : null;

  return (
    <div
      className="flex flex-wrap items-end gap-2"
      role="group"
      aria-label={t.rich.linkGroup}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        // Enter applies from the address and from a checkbox, as in a form. On a button it presses that button.
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          apply();
        }
      }}
    >
      <div className={cn("grid min-w-0 flex-1 gap-1", options ? "basis-full" : "basis-60")}>
        <label htmlFor={id} className="text-sm font-medium">
          {t.rich.linkAddress}
        </label>
        <Input
          id={id}
          ref={field}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      {options ? (
        <>
          {problem}
          <div role="group" aria-label={t.rich.linkOptionsLabel} className="w-full">
            <div className="flex flex-wrap gap-x-5">
              {LINK_OPTIONS.map((option) => (
                <label key={option} className="flex min-h-8 items-center gap-2 text-sm touch:min-h-tap">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={chosen[option] === true}
                    aria-describedby={option === "newTab" ? undefined : `${id}-options`}
                    onChange={(e) => setChosen((now) => ({ ...now, [option]: e.target.checked }))}
                  />
                  {t.rich.linkOptions[option]}
                </label>
              ))}
            </div>
            <p id={`${id}-options`} className="text-xs text-text-2">
              {t.rich.linkOptionsHelp}
            </p>
          </div>
        </>
      ) : null}
      <Button variant="primary" onClick={apply}>
        {t.rich.linkApply}
      </Button>
      {editor.isActive("link") ? (
        <Button
          onClick={() => {
            editor.chain().focus().extendMarkRange("link").unsetLink().run();
            onClose();
          }}
        >
          {t.rich.linkRemove}
        </Button>
      ) : null}
      <Button onClick={onClose}>{t.rich.linkCancel}</Button>
      {options ? null : problem}
    </div>
  );
}
