"use client";

import { monthTitle } from "@studio/core/plan/periods";
import type { Stage } from "@studio/core/plan/stage";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@studio/ui";
import { autopilotText, planText as t } from "../../lib/plan-text";
import { AppSquare } from "./app-square";
import { ideaElement, STAGE_TONE, type IdeaItem } from "./idea-panel";

const stepOf = (stage: Stage) =>
  stage === "idea" ? t.steps.write : stage === "drafting" ? t.steps.continue : t.steps.open;

const step =
  "relative z-10 inline-flex min-h-8 items-center rounded-md border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-hover active:bg-pressed focus-visible:outline-2 disabled:text-text-2 touch:min-h-tap";

/**
 * One idea on the plan: its title, where it belongs, where it stands and its next step. The title opens it in the side
 * panel. By month the card can be dragged to another column, and the Move menu does the same without a pointer.
 */
export function IdeaCard({
  idea: i,
  mark,
  months,
  disabled,
  dragging,
  shape = "card",
  next,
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
  /** "lane": under its stage, so it names its month instead. "row": aligned columns when wide, a card when narrow. */
  shape?: "card" | "lane" | "row";
  /** Where the next step goes: a post's address, or what to do with the idea itself. */
  next: string | ((opener: HTMLElement) => void);
  onOpen: (opener: HTMLElement) => void;
  onMove: (month: string | null) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const current = i.plannedFor?.slice(0, 7) ?? null;
  const lane = shape === "lane";
  const row = shape === "row";
  const word = stepOf(i.stage);
  const when =
    lane && current ? [i.dayLabel, monthTitle(current)].filter(Boolean).join(" ") : (i.dayLabel ?? "");
  // The lane already says where the post stands, except for one that failed.
  const badge = !lane || i.stage === "failed";
  return (
    <li
      id={ideaElement(i.id)}
      tabIndex={-1}
      data-testid="idea"
      draggable={!disabled && !lane}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", i.title);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={`relative grid scroll-mt-40 gap-1.5 rounded-md border border-border p-3 ${
        row
          ? "@2xl:grid-cols-[minmax(0,1fr)_16rem_5.5rem_5.5rem_3.5rem] @2xl:items-center @2xl:gap-x-4 @2xl:py-1.5"
          : ""
      } ${mark ? "bg-ok-bg" : "bg-surface"} ${dragging ? "opacity-60" : ""}`}
    >
      <button
        type="button"
        onClick={(e) => onOpen(e.currentTarget)}
        className={`min-w-0 pr-14 text-left text-sm font-strong text-text [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:underline ${
          row ? "@2xl:truncate @2xl:pr-0" : ""
        }`}
      >
        {i.title}
      </button>
      <p className="flex min-w-0 items-baseline gap-1.5 text-xs text-text-2">
        <AppSquare app={i.appSlug} />
        <span className={`min-w-0 ${row ? "@2xl:truncate" : ""}`}>
          {mark ? <span className="font-medium text-ok">{mark} · </span> : null}
          {when ? `${when} · ` : ""}
          {i.appName ?? t.noApp} · {t.kindWords[i.kind]}
        </span>
      </p>
      <div className={`flex flex-wrap items-center gap-2 ${row ? "@2xl:contents" : ""}`}>
        {i.autopilot?.tone === "failed" ? (
          <span>
            <Badge tone="crit">{autopilotText.failedShort}</Badge>
          </span>
        ) : badge ? (
          <span>
            <Badge tone={STAGE_TONE[i.stage]}>{t.stages[i.stage]}</Badge>
          </span>
        ) : null}
        <span>
          {typeof next === "string" ? (
            <a href={next} aria-label={t.stepFor(word, i.title)} className={step} draggable={false}>
              {word}
            </a>
          ) : (
            <button
              type="button"
              disabled={disabled}
              aria-label={t.stepFor(word, i.title)}
              className={step}
              onClick={(e) => next(e.currentTarget)}
            >
              {word}
            </button>
          )}
        </span>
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
