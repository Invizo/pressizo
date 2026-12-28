"use client";

import { cn } from "@studio/ui";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { plainText } from "../../lib/editor/plain";
import { continueList, insertText, toggleList } from "../../lib/editor/post-text";
import { useTextHistory } from "../editor/use-text-history";

export type TextAction = "ul" | "ol" | "undo" | "redo";
/** What the writing tools of the page can do in one text field. */
export type TextTools = {
  act: (action: TextAction) => void;
  insert: (text: string) => void;
  canUndo: boolean;
  canRedo: boolean;
};
/** Tells the page about a field: its tools, whether it has just been entered, and null when it is gone. */
export type ReportTools = (id: string, tools: TextTools | null, entered: boolean) => void;

type Props = {
  id: string;
  value: string;
  onChange: (text: string) => void;
  /** The field's name, when no label on the page stands for it. */
  label?: string;
  placeholder?: string;
  /** Where the part that is too long starts. */
  overflowFrom?: number | null;
  /** Lines after which a reader has to unfold the text. */
  foldAfter?: number;
  onFold?: (folds: boolean) => void;
  /** Size, padding and least height; the text and the copy behind it share them. */
  className?: string;
  padding: string;
  report: ReportTools;
  /** Pictures from the clipboard. */
  onFiles?: (files: File[]) => void;
  onBlur?: () => void;
  markTestId?: string;
  invalid?: boolean;
  describedBy?: string;
};

/**
 * A plain text field that is as tall as its text and marks what a network would refuse. A copy of the text lies behind
 * it: the copy carries the mark and gives the height, the text area takes the writing. Networks take plain text only, so
 * anything pasted is reduced to its text and lists are made of characters that people see in the post.
 */
export function PostText({
  id,
  value,
  onChange,
  label,
  placeholder,
  overflowFrom = null,
  foldAfter,
  onFold,
  className,
  padding,
  report,
  onFiles,
  onBlur,
  markTestId,
  invalid,
  describedBy,
}: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const history = useTextHistory(area, value, onChange);
  const { canUndo, canRedo } = history;

  function act(action: TextAction) {
    const [s, e] = history.selection();
    if (action === "ul") history.apply(toggleList(value, s, e, "bullet"));
    else if (action === "ol") history.apply(toggleList(value, s, e, "number"));
    else if (action === "undo") history.undo();
    else history.redo();
  }
  const latest = useRef({ act, insert: (_text: string) => {} });
  latest.current = {
    act,
    insert: (text) => history.apply(insertText(value, ...history.selection(), text)),
  };
  const tools = useRef<TextTools | null>(null);
  tools.current = {
    act: (a) => latest.current.act(a),
    insert: (text) => latest.current.insert(text),
    canUndo,
    canRedo,
  };
  useEffect(() => report(id, tools.current, false), [report, id, canUndo, canRedo]);
  useEffect(() => () => report(id, null, false), [report, id]);

  const [fold, setFold] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = copy.current;
    if (!el || !foldAfter) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const top = parseFloat(style.paddingTop) + foldAfter * parseFloat(style.lineHeight);
      const end = el.offsetHeight - parseFloat(style.paddingBottom);
      setFold(value !== "" && end > top + 2 ? top : null);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const size = new ResizeObserver(measure);
    size.observe(el);
    return () => size.disconnect();
  }, [foldAfter, value]);
  const folds = fold !== null;
  const tellFold = useRef(onFold);
  tellFold.current = onFold;
  useEffect(() => tellFold.current?.(folds), [folds]);

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (history.onUndoKey(e)) return;
    if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    const [s, end] = history.selection();
    const next = s === end ? continueList(value, s) : null;
    if (next) {
      e.preventDefault();
      history.apply(next);
    }
  }

  let marked: ReactNode = value;
  if (overflowFrom !== null)
    marked = (
      <>
        {value.slice(0, overflowFrom)}
        <mark className="bg-crit-bg text-transparent underline decoration-crit decoration-2 underline-offset-3">
          {value.slice(overflowFrom)}
        </mark>
      </>
    );

  const shared =
    "col-start-1 row-start-1 m-0 block w-full whitespace-pre-wrap [overflow-wrap:anywhere] [font:inherit] [letter-spacing:inherit]";
  return (
    <div className={cn("relative grid rounded-md text-text", className)}>
      <div
        ref={copy}
        aria-hidden="true"
        data-testid={overflowFrom === null ? undefined : markTestId}
        className={cn(shared, padding, "pointer-events-none select-none text-transparent")}
      >
        {marked}
        {"\n"}
      </div>
      {folds ? (
        <div
          aria-hidden="true"
          style={{ top: fold }}
          className="pointer-events-none absolute inset-x-1.5 border-t border-dashed border-input-border"
        />
      ) : null}
      <textarea
        id={id}
        ref={area}
        rows={1}
        value={value}
        aria-label={label}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={cn(
          shared,
          padding,
          "resize-none overflow-hidden rounded-md bg-transparent text-text placeholder:text-text-2 placeholder:opacity-100",
        )}
        onChange={(e) => onChange(plainText(e.target.value))}
        onKeyDown={onKeyDown}
        onFocus={() => report(id, tools.current, true)}
        onBlur={onBlur}
        onPaste={(e) => {
          const files = [...(e.clipboardData.files ?? [])];
          const text = e.clipboardData.getData("text/plain");
          // Word processors put a picture of the text beside the text: then the words are what was meant. A file copied
          // on the desktop brings its name along as text.
          const names = files.map((f) => f.name);
          const onlyFiles = text.split("\n").every((line) => !line.trim() || names.includes(line.trim()));
          if (files.length > 0 && onlyFiles) {
            if (!onFiles) return;
            e.preventDefault();
            onFiles(files);
            return;
          }
          e.preventDefault();
          const el = e.currentTarget;
          history.apply(insertText(el.value, el.selectionStart, el.selectionEnd, plainText(text)));
        }}
      />
    </div>
  );
}
