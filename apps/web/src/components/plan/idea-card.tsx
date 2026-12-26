"use client";

import { monthTitle } from "@studio/core/plan/periods";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@studio/ui";
import { planText as t } from "../../lib/plan-text";
import { ideaElement, STAGE_TONE, type IdeaItem } from "./idea-panel";

/**
 * One idea on the board: its title, where it belongs and where it stands. The title opens it in the side panel. The
 * card can be dragged to another column, and the Move menu does the same without a pointer.
 */
export function IdeaCard({
  idea: i,
  mark,
  months,
  disabled,
  dragging,
  row = false,
  onOpen,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  idea: IdeaItem;
  /** Words shown before the details while this is the idea just saved or moved. */
  mark: string | null;
  /** The months it can be moved to, besides Unscheduled. */
  months: string[];
  disabled: boolean;
  dragging: boolean;
  /** On a wide container the idea is one row of aligned columns instead of a card. Narrow, it stays a card. */
  row?: boolean;
  onOpen: (opener: HTMLElement) => void;
  onMove: (month: string | null) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const current = i.plannedFor?.slice(0, 7) ?? null;
  return (
    <li
      id={ideaElement(i.id)}
      tabIndex={-1}
      data-testid="idea"
      draggable={!disabled}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", i.title);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={`relative grid scroll-mt-40 gap-1 rounded-md border border-border p-3 ${
        row
          ? "@2xl:grid-cols-[minmax(0,1fr)_16rem_6.5rem_3.5rem] @2xl:items-center @2xl:gap-x-4 @2xl:py-2"
          : ""
      } ${mark ? "bg-ok-bg" : "bg-surface"} ${dragging ? "opacity-60" : ""}`}
    >
      <button
        type="button"
        onClick={(e) => onOpen(e.currentTarget)}
        className={`min-w-0 pr-14 text-left text-sm font-strong text-text after:absolute after:inset-0 focus-visible:underline ${
          row ? "@2xl:truncate @2xl:pr-0" : ""
        }`}
      >
        {i.title}
      </button>
      <p className={`text-xs text-text-2 ${row ? "@2xl:truncate" : ""}`}>
        {mark ? <span className="font-medium text-ok">{mark} · </span> : null}
        {i.dayLabel ? `${i.dayLabel} · ` : ""}
        {i.appName ?? t.noApp} · {t.kindWords[i.kind]}
      </p>
      <div>
        <Badge tone={STAGE_TONE[i.stage]}>{t.stages[i.stage]}</Badge>
      </div>
      <div className={`absolute right-2 top-2 z-10 ${row ? "@2xl:static @2xl:justify-self-end" : ""}`}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="plain" disabled={disabled} aria-label={t.moveIdea(i.title)}>
              {t.move}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>{t.moveTo}</DropdownMenuLabel>
            {[null, ...months].map((m) => (
              <DropdownMenuItem key={m ?? "none"} disabled={m === current} onSelect={() => onMove(m)}>
                {m ? monthTitle(m) : t.unscheduled}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
