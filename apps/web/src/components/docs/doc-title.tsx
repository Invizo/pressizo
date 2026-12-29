"use client";

import { DOC_LIMITS } from "@studio/core/docs/schema";
import { useToast } from "@studio/ui";
import { forwardRef, useEffect, useRef } from "react";
import { docCall } from "../../lib/docs-api";
import { docsText as t } from "../../lib/docs-text";
import { useDocs } from "./docs-context";

const WAIT = 700;

/** The title, typed where it stands. It wraps like a heading and never holds a line break. */
export const DocTitle = forwardRef<
  HTMLTextAreaElement,
  {
    docId: string;
    value: string;
    /** What an empty title says, and what the doc is called until it has one. */
    placeholder?: string;
    readOnly: boolean;
    onChange: (title: string) => void;
    /** The server has answered, so what it says from now on is the title. */
    onSettled: (title: string | null) => void;
    /** Enter in the title goes on to the text. */
    onLeave: () => void;
  }
>(function DocTitle({ docId, value, placeholder = t.untitled, readOnly, onChange, onSettled, onLeave }, ref) {
  const { csrfToken } = useDocs();
  const { show } = useToast();
  const waiting = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = async () => {
    const title = waiting.current;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (title === null) return;
    waiting.current = null;
    const answer = await docCall(`/${docId}`, csrfToken, {
      method: "PATCH",
      body: { title },
      keepalive: true,
    });
    if (waiting.current !== null) return;
    if (answer.ok) return onSettled(title);
    if (answer.status !== 0 && answer.status !== 429 && answer.status < 500) {
      onSettled(null);
      return show({ title: answer.message, tone: "error" });
    }
    // No answer: the title waits like the text does.
    waiting.current = title;
    timer.current = setTimeout(() => void latest.current(), 5_000);
  };
  const latest = useRef(save);
  latest.current = save;

  useEffect(() => {
    const closing = (event: BeforeUnloadEvent) => {
      if (waiting.current === null) return;
      void latest.current();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", closing);
    return () => {
      window.removeEventListener("beforeunload", closing);
      void latest.current();
    };
  }, []);

  return (
    <div className="px-4 pb-3 pt-4 desktop:pl-17 desktop:pr-8">
      <h1 className="sr-only">{value || placeholder}</h1>
      {/* The hidden copy sets the height, so a long title grows instead of scrolling. */}
      <div
        data-value={value || placeholder}
        className={
          "doc-title -mx-1 grid max-w-[34ch] after:invisible after:px-1 after:whitespace-pre-wrap " +
          "after:[grid-area:1/1] after:[overflow-wrap:anywhere] after:content-[attr(data-value)_'_']"
        }
      >
        <textarea
          ref={ref}
          rows={1}
          value={value}
          readOnly={readOnly}
          maxLength={DOC_LIMITS.title}
          placeholder={placeholder}
          aria-label={t.page.titleLabel}
          className={
            "w-full resize-none overflow-hidden bg-transparent px-1 tracking-[inherit] [grid-area:1/1] " +
            // A box around the biggest words of the page would be the loudest thing on it.
            "[overflow-wrap:anywhere] outline-none placeholder:text-text-2 " +
            "focus-visible:shadow-[0_2px_0_var(--color-focus)] focus-visible:outline-none"
          }
          onChange={(e) => {
            const title = e.target.value.replace(/\s*\n\s*/g, " ");
            onChange(title);
            waiting.current = title;
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => void latest.current(), WAIT);
          }}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            const { selectionStart, selectionEnd } = e.currentTarget;
            const end = selectionStart === value.length && selectionEnd === value.length;
            if (e.nativeEvent.isComposing || !(e.key === "Enter" || (e.key === "ArrowDown" && end))) return;
            e.preventDefault();
            onLeave();
          }}
        />
      </div>
    </div>
  );
});
