"use client";

import type { FormatKind } from "@studio/core/blog/format";
import { editorText as t } from "../../lib/editor-text";

const ORDER: FormatKind[] = ["h2", "h3", "bold", "italic", "link", "ul", "ol", "quote", "code", "image"];

/** Formatting buttons above the text. Each has a visible short label and a full accessible name. */
export function Toolbar({ onFormat, disabled }: { onFormat: (kind: FormatKind) => void; disabled: boolean }) {
  return (
    <div role="toolbar" aria-label={t.toolbarLabel} className="flex flex-wrap gap-1">
      {ORDER.map((kind) => (
        <button
          key={kind}
          type="button"
          disabled={disabled}
          aria-label={t.toolbar[kind].label}
          title={t.toolbar[kind].label}
          onClick={() => onFormat(kind)}
          className={`inline-flex min-h-8 min-w-8 items-center justify-center rounded-md border border-border bg-surface px-2 text-sm hover:bg-hover active:bg-pressed disabled:cursor-not-allowed disabled:opacity-60 touch:min-h-tap touch:min-w-tap ${
            kind === "bold" ? "font-strong" : kind === "italic" ? "italic" : ""
          }`}
        >
          {t.toolbar[kind].short}
        </button>
      ))}
    </div>
  );
}
