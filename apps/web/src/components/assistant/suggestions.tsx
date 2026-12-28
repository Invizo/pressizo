"use client";

import { cn } from "@studio/ui";
import { usePathname } from "next/navigation";
import type { RefObject } from "react";
import { suggestionsFor } from "../../lib/assistant-text";
import type { Assistant } from "./assistant";

export const chipButton =
  "min-h-8 max-w-full truncate rounded-panel bg-surface px-3.5 text-left text-sm text-text shadow-control hover:bg-hover active:bg-pressed touch:min-h-tap";

/** What can be done from here, to pick from. One that needs more words goes into the field, the others are sent. */
export function Suggestions({
  assistant,
  field,
  labelledBy,
  className,
}: {
  assistant: Assistant;
  field: RefObject<HTMLTextAreaElement | null>;
  labelledBy?: string;
  className?: string;
}) {
  const pathname = usePathname();
  function pick(text: string) {
    const unfinished = text.endsWith(" ");
    if (!unfinished && assistant.ai.model) assistant.ask({ text, mentions: [], files: [] });
    else assistant.setDraft({ ...assistant.draft, text, mentions: [] });
    // A phone opens its keyboard only when there is something to add.
    if (unfinished || !window.matchMedia("(pointer: coarse)").matches)
      requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
  }
  return (
    <ul aria-labelledby={labelledBy} className={cn("m-0 flex list-none flex-wrap gap-2 p-0", className)}>
      {suggestionsFor(pathname, assistant.visibleHrefs).map((s) => (
        <li key={s.label} className="min-w-0">
          <button type="button" onClick={() => pick(s.text)} className={chipButton}>
            {s.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
