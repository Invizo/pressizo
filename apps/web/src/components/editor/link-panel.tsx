"use client";

import type { Editor } from "@tiptap/core";
import { Button, Input } from "@studio/ui";
import { useEffect, useId, useRef, useState } from "react";
import { editorText as t } from "../../lib/editor-text";

const SAFE_LINK = /^(https?:\/\/|mailto:)\S+$/i;

/** Asks for the address of a link and puts it on the selected text. Rendered while the panel is open. */
export function LinkPanel({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(
    () => (editor.getAttributes("link").href as string | undefined) ?? "https://",
  );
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
    const chain = editor.chain().focus().extendMarkRange("link");
    // With nothing selected there is no text to carry the link, so the address becomes the text.
    if (editor.state.selection.empty && !editor.isActive("link"))
      chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    else chain.setLink({ href }).run();
    onClose();
  }

  return (
    <div className="flex flex-wrap items-end gap-2" role="group" aria-label={t.rich.linkGroup}>
      <div className="grid min-w-0 flex-1 gap-1">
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
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              apply();
            }
            if (e.key === "Escape") onClose();
          }}
        />
      </div>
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
      {error ? (
        <p id={`${id}-error`} role="alert" className="w-full text-sm text-crit">
          {error}
        </p>
      ) : null}
    </div>
  );
}
