"use client";

import { useMemo, useRef } from "react";
import { applySuggestion, type Snapshot, type Target } from "./chat-model";
import type { AiField } from "./ai-assist";

/**
 * Lets AiAssist work on a controlled <textarea> found by its id. Accept goes through the browser's own
 * insert command first, so Undo (Ctrl+Z) in the field brings the old text back; if the browser refuses, the
 * value is set directly.
 */
export function useTextareaField(id: string, value: string, setValue: (next: string) => void): AiField {
  const latest = useRef(value);
  latest.current = value;
  const set = useRef(setValue);
  set.current = setValue;
  return useMemo<AiField>(
    () => ({
      read(): Snapshot {
        const el = document.getElementById(id) as HTMLTextAreaElement | null;
        const v = latest.current;
        return { value: v, start: el?.selectionStart ?? v.length, end: el?.selectionEnd ?? v.length };
      },
      apply(snapshot: Snapshot, target: Target, suggestion: string): boolean {
        const next = applySuggestion(latest.current, snapshot, target, suggestion);
        if (next === null) return false;
        const el = document.getElementById(id) as HTMLTextAreaElement | null;
        let done = false;
        if (el) {
          el.focus();
          el.setSelectionRange(target.start, target.end);
          done =
            typeof document.execCommand === "function" &&
            document.execCommand("insertText", false, suggestion);
        }
        if (!done || el?.value !== next) {
          set.current(next);
          if (el) {
            const caret = target.start + suggestion.length;
            requestAnimationFrame(() => el.setSelectionRange(caret, caret));
          }
        }
        return true;
      },
    }),
    [id],
  );
}
