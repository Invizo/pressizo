"use client";

import { useEditorWords } from "./editor-words";

type Props = {
  value: string;
  readOnly: boolean;
  autoFocus: boolean;
  error: string | undefined;
  onChange: (title: string) => void;
  /** Enter in the title goes on to the text. */
  onLeave: () => void;
};

/** The title, typed where the post shows it and at that size. It wraps like a heading but never holds a line break. */
export function TitleField({ value, readOnly, autoFocus, error, onChange, onLeave }: Props) {
  const t = useEditorWords();
  return (
    <div className="grid gap-1">
      <label htmlFor="post-title" className="sr-only">
        {t.titleLabel}
      </label>
      {/* The hidden copy sets the height, so a long title grows instead of scrolling. */}
      <div
        data-value={value || t.titlePlaceholder}
        className={
          "post-preview-title -mx-2 grid after:invisible after:px-2 after:py-1 after:whitespace-pre-wrap " +
          "after:[grid-area:1/1] after:[overflow-wrap:anywhere] after:content-[attr(data-value)_'_']"
        }
      >
        <textarea
          id="post-title"
          rows={1}
          value={value}
          readOnly={readOnly}
          maxLength={300}
          autoFocus={autoFocus}
          placeholder={t.titlePlaceholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "post-title-error" : undefined}
          className={
            "w-full resize-none overflow-hidden rounded-md bg-transparent px-2 py-1 tracking-[inherit] " +
            "[grid-area:1/1] [overflow-wrap:anywhere] placeholder:text-text-2"
          }
          onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onLeave();
          }}
        />
      </div>
      {error ? (
        <p id="post-title-error" role="alert" className="text-xs font-medium text-crit">
          {error}
        </p>
      ) : null}
    </div>
  );
}
