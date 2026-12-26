"use client";

import type { DaySeries } from "@studio/networks/analytics/daily";
import type { Channel } from "@studio/networks/analytics/numbers";
import { cn } from "@studio/ui";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { axisLabel, axisTicks, dayLabel, labelledDays, runsOf } from "../../lib/chart";
import { homeText as t } from "../../lib/home-text";
import { ChannelMark, channelColour } from "./channel-mark";

const WEEK = 7;

/**
 * One line per channel over the days of the period. The pointer, a finger or the arrow keys pick a day and the box
 * beside it names every value of that day. The names above the chart switch lines off and on. Drawn in percent, so
 * it is complete in the server's HTML and needs no measuring; only the line itself is SVG.
 */
export function LineChart({
  label,
  days,
  series,
  signed = false,
  missing,
}: {
  label: string;
  days: string[];
  series: DaySeries<Channel>[];
  /** Write a gain as "+4". */
  signed?: boolean;
  /** The words for a day without a value. */
  missing: string;
}) {
  const [hidden, setHidden] = useState<Channel[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const last = days.length - 1;
  const chosen = series.filter((s) => !hidden.includes(s.key));
  // Another period or app may leave only lines that were switched off: then all of them show.
  const shown = chosen.length > 0 ? chosen : series;
  const at = picked === null ? null : Math.min(picked, last);

  const ticks = axisTicks(shown.flatMap((s) => s.values.filter((v) => v !== null)));
  const low = ticks[0]!;
  const high = ticks.at(-1)!;
  const x = (index: number) => (index / last) * 100;
  const y = (value: number) => 100 - ((value - low) / (high - low)) * 100;
  const axis = ticks.map((tick) => axisLabel(tick, high));
  const write = (value: number | null | undefined) =>
    value === null || value === undefined
      ? missing
      : `${signed && value > 0 ? "+" : ""}${value.toLocaleString("en-GB")}`;

  function toggle(key: Channel) {
    const next = hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];
    setHidden(series.every((s) => next.includes(s.key)) ? [] : next);
  }

  function onPointer(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const index = Math.round(((e.clientX - box.left) / box.width) * last);
    setPicked(Math.max(0, Math.min(last, index)));
  }

  function onKey(e: KeyboardEvent) {
    const from = at ?? last;
    const to: Record<string, number | null> = {
      ArrowLeft: from - 1,
      ArrowDown: from - 1,
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      PageDown: from - WEEK,
      PageUp: from + WEEK,
      Home: 0,
      End: last,
      Escape: null,
    };
    const target = to[e.key];
    if (target === undefined) return;
    e.preventDefault();
    setPicked(target === null ? null : Math.max(0, Math.min(last, target)));
  }

  const spoken = at ?? last;
  return (
    <div className="@container grid gap-3">
      <ul aria-label={t.linesLabel} className="-ml-2 flex flex-wrap gap-x-2">
        {series.map((s) => {
          const on = shown.includes(s);
          const name = (
            <>
              <span className="relative inline-grid w-6 place-items-center" aria-hidden="true">
                <span
                  className="absolute inset-x-0 h-0.5 rounded-full"
                  style={{ background: channelColour(s.key) }}
                />
                <span className="relative">
                  <ChannelMark channel={s.key} />
                </span>
              </span>
              {s.name}
            </>
          );
          return (
            <li key={s.key}>
              {series.length > 1 ? (
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(s.key)}
                  className={cn(
                    "inline-flex min-h-7 items-center gap-2 rounded-md px-2 text-sm hover:bg-hover active:bg-pressed touch:min-h-tap",
                    !on && "text-text-2 line-through",
                  )}
                >
                  {name}
                </button>
              ) : (
                <span className="inline-flex min-h-7 items-center gap-2 px-2 text-sm">{name}</span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 pr-5 pt-2 text-xs tabular-nums text-text-2">
        <div aria-hidden="true" className="relative">
          <span className="invisible">{axis.reduce((a, b) => (b.length > a.length ? b : a))}</span>
          {ticks.map((tick, i) => (
            <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(tick)}%` }}>
              {axis[i]}
            </span>
          ))}
        </div>
        <div className="relative h-60">
          {ticks.map((tick) => (
            <div
              key={tick}
              aria-hidden="true"
              className={cn(
                "absolute inset-x-0 border-t",
                tick === 0 ? "border-input-border/60" : "border-border",
              )}
              style={{ top: `${y(tick)}%` }}
            />
          ))}
          {at !== null ? (
            <div
              aria-hidden="true"
              className="absolute inset-y-0 w-px bg-input-border"
              style={{ left: `${x(at)}%` }}
            />
          ) : null}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="absolute inset-0 size-full overflow-visible"
          >
            {shown.map((s) => (
              <path
                key={s.key}
                data-channel={s.key}
                d={runsOf(s.values)
                  .map(
                    (run) =>
                      `M${run.map((p) => `${x(p.index).toFixed(3)} ${y(p.value).toFixed(3)}`).join("L")}`,
                  )
                  .join("")}
                fill="none"
                stroke={channelColour(s.key)}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {shown.flatMap((s) =>
            marksOf(s.values, at).map((index) => (
              <span
                key={`${s.key}-${index}`}
                aria-hidden="true"
                className="absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${x(index)}%`, top: `${y(s.values[index]!)}%` }}
              >
                <ChannelMark channel={s.key} size={13} />
              </span>
            )),
          )}
          <div
            role="slider"
            tabIndex={0}
            aria-label={t.pickDay(label)}
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={spoken}
            aria-valuetext={`${dayLabel(days[spoken]!, true)}: ${shown.map((s) => `${s.name} ${write(s.values[spoken])}`).join(", ")}`}
            onPointerMove={onPointer}
            onPointerDown={onPointer}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") setPicked(null);
            }}
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) setPicked((v) => v ?? last);
            }}
            onBlur={() => setPicked(null)}
            onKeyDown={onKey}
            className="absolute inset-0 cursor-crosshair touch-pan-y rounded-sm"
          />
          {at !== null ? (
            <div
              aria-hidden="true"
              data-testid="chart-day"
              className="pointer-events-none absolute top-0 z-10 grid w-44 gap-1 rounded-md bg-surface p-3 text-text shadow-pop"
              style={
                at > last / 2
                  ? { right: `clamp(0px, calc(${100 - x(at)}% + 12px), calc(100% - 11rem))` }
                  : { left: `clamp(0px, calc(${x(at)}% + 12px), calc(100% - 11rem))` }
              }
            >
              <p className="font-medium">{dayLabel(days[at]!, true)}</p>
              {shown.map((s) => (
                <p key={s.key} className="flex items-center gap-2">
                  <ChannelMark channel={s.key} size={11} />
                  <span className="flex-1 text-text-2">{s.name}</span>
                  <span className="text-right font-medium">{write(s.values[at])}</span>
                </p>
              ))}
            </div>
          ) : null}
        </div>
        <div aria-hidden="true" className="relative col-start-2 h-4">
          {labelledDays(days.length).map(({ index, sparse }) => (
            <span
              key={index}
              className={cn("absolute -translate-x-1/2 whitespace-nowrap", !sparse && "hidden @xl:inline")}
              style={{ left: `${x(index)}%` }}
            >
              {dayLabel(days[index]!)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Where a line carries its mark: at its first highest day, at a day with no neighbour to draw to, and at the picked day. */
function marksOf(values: (number | null)[], at: number | null): number[] {
  const known = values.filter((v) => v !== null);
  const top = Math.max(...known);
  const marks = new Set(runsOf(values).flatMap((run) => (run.length === 1 ? [run[0]!.index] : [])));
  if (known.length > 0 && top !== 0) marks.add(values.indexOf(top));
  if (at !== null && typeof values[at] === "number") marks.add(at);
  return [...marks];
}
