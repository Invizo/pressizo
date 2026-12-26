import { useLayoutEffect, useReducer, useRef, type RefObject } from "react";
import {
  canRedo,
  canUndo,
  record,
  redo,
  startHistory,
  undo,
  type History,
  type Snap,
} from "../../lib/editor/post-text";

/** Undo, redo and the caret of a text area whose buttons change its text, which the browser's own undo forgets. */
export function useTextHistory(
  area: RefObject<HTMLTextAreaElement | null>,
  value: string,
  onChange: (text: string) => void,
) {
  const history = useRef<History>(startHistory({ text: value, start: value.length, end: value.length }));
  /** Where the caret goes once React has written the new text. */
  const place = useRef<{ start: number; end: number } | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  useLayoutEffect(() => {
    const el = area.current;
    if (value !== history.current.now.text) {
      const caret = place.current ?? { start: el?.selectionStart ?? 0, end: el?.selectionEnd ?? 0 };
      history.current = record(history.current, { text: value, ...caret }, Date.now());
      rerender();
    }
    if (el && place.current) el.setSelectionRange(place.current.start, place.current.end);
    place.current = null;
  }, [area, value]);

  function apply(next: Snap) {
    area.current?.focus();
    if (next.text === value) {
      area.current?.setSelectionRange(next.start, next.end);
      return;
    }
    place.current = { start: next.start, end: next.end };
    onChange(next.text);
  }

  function step(move: (h: History) => History) {
    const next = move(history.current);
    if (next === history.current) return;
    history.current = next;
    apply(next.now);
    rerender();
  }

  return {
    apply,
    undo: () => step(undo),
    redo: () => step(redo),
    canUndo: canUndo(history.current),
    canRedo: canRedo(history.current),
    selection: (): [number, number] => {
      const el = area.current;
      return el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    },
    /** Takes the undo and redo keys. True when the key was one of them. */
    onUndoKey: (e: React.KeyboardEvent): boolean => {
      const key = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || e.altKey || (key !== "z" && key !== "y")) return false;
      e.preventDefault();
      step(key === "y" || e.shiftKey ? redo : undo);
      return true;
    },
  };
}
