"use client";

import type { TaskLine } from "@studio/core/work/list";
import { addDays, daysBetween } from "@studio/core/work/days";
import { Button, ChevronLeftIcon, ChevronRightIcon, cn } from "@studio/ui";
import { useState } from "react";
import { dayLabel, longDay } from "../../lib/day-label";
import { workText } from "../../lib/work-text";
import { barOf, dueWords, LINE_DAYS, lineFrom } from "../../lib/work-view";
import { useWork } from "./work-context";

const t = workText.line;
const WEEKS = Array.from({ length: LINE_DAYS / 7 }, (_, week) => week);
/** Weeks one press goes on, so two of them stay in sight. */
const STEP = 4;

/** Six weeks with one bar for each task, from its start to the day it is due. */
export function TaskLines({
  tasks,
  hrefOf,
  onOpen,
}: {
  tasks: TaskLine[];
  hrefOf: (id: string) => string;
  onOpen: (id: string) => void;
}) {
  const { today } = useWork();
  const [weeks, setWeeks] = useState(0);
  const from = lineFrom(today, weeks);
  const rows = tasks.flatMap((task) => {
    const bar = barOf(task, from);
    return bar ? [{ task, bar }] : [];
  });
  const noDay = tasks.filter((task) => !task.dueOn).length;
  const outside = tasks.length - noDay - rows.length;
  const now = daysBetween(from, today);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" aria-label={t.earlier} onClick={() => setWeeks(weeks - STEP)}>
          <ChevronLeftIcon />
        </Button>
        <Button size="icon" aria-label={t.later} onClick={() => setWeeks(weeks + STEP)}>
          <ChevronRightIcon />
        </Button>
        {weeks !== 0 ? <Button onClick={() => setWeeks(0)}>{t.now}</Button> : null}
        <p aria-live="polite" className="text-sm font-medium tabular-nums">
          {t.weeks(dayLabel(from, today), dayLabel(addDays(from, LINE_DAYS - 1), today))}
        </p>
      </div>
      <div
        role="region"
        aria-label={t.label}
        tabIndex={0}
        className="relative overflow-x-auto rounded-lg bg-surface shadow-card"
      >
        <div
          className="relative grid min-w-[58rem] grid-cols-[var(--name)_repeat(42,minmax(0,1fr))] [--name:13rem] phone:[--name:8.5rem]"
          style={{ gridTemplateRows: `2rem repeat(${Math.max(rows.length, 1)}, auto)` }}
        >
          {WEEKS.map((week) => (
            <span
              key={week}
              className="border-b border-l border-border px-1.5 text-xs leading-8 text-text-2 tabular-nums"
              style={{ gridRow: 1, gridColumn: `${week * 7 + 2} / span 7` }}
            >
              {dayLabel(addDays(from, week * 7), today).replace(/^\w+ /, "")}
            </span>
          ))}
          {/* The lines between weeks go down through every row. */}
          {WEEKS.map((week) => (
            <span
              key={week}
              aria-hidden="true"
              className="border-l border-border"
              style={{ gridRow: "2 / -1", gridColumn: `${week * 7 + 2} / span 7` }}
            />
          ))}
          {now >= 0 && now < LINE_DAYS ? (
            <span
              aria-hidden="true"
              className="bg-nav-on"
              style={{ gridRow: "2 / -1", gridColumn: now + 2 }}
            />
          ) : null}
          <span
            className="sticky left-0 z-2 border-b border-border bg-surface px-3 text-xs leading-8 text-text-2"
            style={{ gridRow: 1, gridColumn: 1 }}
          >
            {t.task}
          </span>
          {rows.length === 0 ? (
            <p className="relative z-1 px-3 py-4 text-text-2" style={{ gridRow: 2, gridColumn: "1 / -1" }}>
              {t.nothing}
            </p>
          ) : null}
          {rows.map(({ task, bar }, i) => {
            const { late } = dueWords(task.dueOn!, today, task.done);
            const says = [
              late > 0 ? workText.task.late(late) : task.done ? t.isDone : "",
              task.person?.name ?? workText.task.nobody,
            ].filter(Boolean);
            // The words stand behind the bar, and before it where the weeks end.
            const before = bar.to > LINE_DAYS - 12 && bar.from > 8;
            return (
              <div key={task.id} data-task={task.id} className="contents">
                <span
                  className="sticky left-0 z-2 flex min-h-10 min-w-0 items-center border-t border-border bg-surface px-3 touch:min-h-tap"
                  style={{ gridRow: i + 2, gridColumn: 1 }}
                >
                  <a
                    href={hrefOf(task.id)}
                    aria-label={[
                      t.bar(task.name, task.startsOn && longDay(task.startsOn), longDay(task.dueOn!)),
                      ...says,
                    ].join(", ")}
                    title={task.name}
                    className="min-w-0 truncate text-sm font-medium text-text no-underline hover:underline touch:flex touch:min-h-tap touch:items-center"
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                      e.preventDefault();
                      onOpen(task.id);
                    }}
                  >
                    <span className="truncate">{task.name}</span>
                  </a>
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative z-1 my-auto h-5 cursor-pointer rounded-sm",
                    late > 0 ? "bg-crit-fill" : task.done ? "bg-input-border" : "bg-primary",
                  )}
                  style={{ gridRow: i + 2, gridColumn: `${bar.from + 2} / ${bar.to + 3}` }}
                  onClick={() => onOpen(task.id)}
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative z-1 my-auto truncate px-1.5 text-xs",
                    before && "text-right",
                    late > 0 ? "font-medium text-crit" : "text-text-2",
                  )}
                  style={{
                    gridRow: i + 2,
                    gridColumn: before ? `2 / ${bar.from + 2}` : `${bar.to + 3} / -1`,
                  }}
                >
                  {says.join(", ")}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {noDay > 0 ? <p className="text-sm text-text-2">{t.noDay(noDay)}</p> : null}
      {outside > 0 ? <p className="text-sm text-text-2">{t.outside(outside)}</p> : null}
    </div>
  );
}
