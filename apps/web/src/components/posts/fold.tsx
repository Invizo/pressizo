"use client";

import { ChevronDownIcon } from "@studio/ui";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { PANEL_TITLE } from "./panel";

const FOLDED_KEY = "studio-editor-folded";

function readFolded(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

type Props = {
  title: string;
  testId: string;
  /** Open at the start. What the member folds then stays folded in this browser, for every post. */
  startsOpen?: boolean;
  /** Holds something the member has to see now, so it opens even when it was folded. */
  attention?: boolean;
  onOpen?: () => void;
  children: ReactNode;
};

/**
 * One section of the settings column. Its heading opens and folds it.
 * A folded section stays in the page: the editor opens it when one of its fields needs an answer.
 */
export function Fold({ title, testId, startsOpen = false, attention = false, onOpen, children }: Props) {
  const details = useRef<HTMLDetailsElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!details.current || !startsOpen) return;
    if (attention) details.current.open = true;
    else if (readFolded().includes(testId)) details.current.open = false;
  }, [attention, startsOpen, testId]);

  /** Only a click is remembered, not a section that the editor opened by itself. */
  function remember() {
    if (!startsOpen || !details.current) return;
    const others = readFolded().filter((id) => id !== testId);
    const willFold = details.current.open;
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify(willFold ? [...others, testId] : others));
    } catch {
      // Without storage the section still folds, for this visit.
    }
  }

  return (
    <section aria-labelledby={titleId} className="min-w-0 border-t border-border first:border-t-0">
      <details
        ref={details}
        open={startsOpen}
        data-testid={testId}
        className="group"
        onToggle={(e) => {
          if (e.target === e.currentTarget && e.currentTarget.open) onOpen?.();
        }}
      >
        <summary
          onClick={remember}
          className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-5 -outline-offset-2 hover:bg-hover active:bg-pressed [&::-webkit-details-marker]:hidden"
        >
          <h2 id={titleId} className={`flex-1 ${PANEL_TITLE}`}>
            {title}
          </h2>
          <ChevronDownIcon
            size={18}
            className="flex-none text-text-2 transition-transform duration-(--motion-fast) group-open:rotate-180"
          />
        </summary>
        <div className="grid min-w-0 content-start gap-3 px-5 pt-1 pb-5">{children}</div>
      </details>
    </section>
  );
}
