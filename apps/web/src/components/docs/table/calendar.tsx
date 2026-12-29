"use client";

import { addDays, monthGrid, shiftAnchor } from "@studio/core/calendar/days";
import { formatInZone } from "@studio/core/blog/time";
import type { Column } from "@studio/core/docs/table/columns";
import type { TableRow } from "@studio/core/docs/table/rows";
import {
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  cn,
  Input,
  PlusIcon,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@studio/ui";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { longDay } from "../../../lib/day-label";
import { cellWords } from "../../../lib/docs-table/look";
import { tablesText as t } from "../../../lib/tables-text";
import { AddRow, RowField } from "./add-row";
import { CellShow } from "./cells";
import { useTable } from "./table-use";

const IN_CELL = 4;
const monthName = (month: string) => formatInZone(new Date(`${month}-15T12:00:00Z`), "UTC", "MMMM yyyy");
const weekday = (day: string) => formatInZone(new Date(`${day}T12:00:00Z`), "UTC", "EEE");

/** Rows on their day. Where a month does not fit beside itself, as on a phone, it is a list of days. */
export function TableCalendar({ column, columns }: { column: Column; columns: Column[] }) {
  const { state, store, today, set, readOnly } = useTable();
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (state.shown?.kind !== "calendar") return null;
  const { month, more, undatedTotal } = state.shown;
  const days = monthGrid(`${month}-01`);
  const byDay = new Map<string, TableRow[]>();
  const undated: TableRow[] = [];
  for (const row of state.rows) {
    const day = row.values[column.id] as string | undefined;
    if (!day) undated.push(row);
    else byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  const inMonth = days.some((d) => d.startsWith(month) && byDay.has(d));
  const go = (by: -1 | 1) => store.setMonth(shiftAnchor("month", `${month}-01`, by).slice(0, 7));
  const last = addDays(days.at(-1)!, -6);

  const chips = (rows: TableRow[]) =>
    rows.map((row) => (
      <Chip
        key={row.id}
        row={row}
        column={column}
        columns={columns}
        open={open === row.id}
        onOpen={(on) => setOpen(on ? row.id : null)}
        dragged={dragged === row.id}
        onDrag={readOnly || row.locked ? undefined : (on) => setDragged(on ? row.id : null)}
      />
    ));
  const dropOn = (day: string | null) =>
    dragged
      ? {
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
            setOver(day ?? "none");
          },
          onDragLeave: (e: DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            const row = state.rows.find((r) => r.id === dragged);
            setDragged(null);
            setOver(null);
            if (row && (row.values[column.id] ?? null) !== day)
              void set(row, { values: { [column.id]: day } });
          },
        }
      : {};

  return (
    <div className="@container grid gap-3">
      <div className="flex flex-wrap items-center gap-1">
        <h3 aria-live="polite" className="mr-2 min-w-36 font-sans text-md font-strong">
          {monthName(month)}
        </h3>
        <span className="flex items-center gap-1" data-print-hide="">
          <Button size="icon" aria-label={t.calendar.before} onClick={() => go(-1)}>
            <ChevronLeftIcon size={16} />
          </Button>
          <Button size="icon" aria-label={t.calendar.after} onClick={() => go(1)}>
            <ChevronRightIcon size={16} />
          </Button>
          {today.startsWith(month) ? null : (
            <Button onClick={() => store.setMonth(today.slice(0, 7))}>{t.calendar.today}</Button>
          )}
        </span>
      </div>
      <div className="grid gap-px rounded-md @min-[34rem]:overflow-hidden @min-[34rem]:border @min-[34rem]:border-border @min-[34rem]:bg-border">
        <div
          aria-hidden="true"
          className="hidden grid-cols-7 gap-px bg-surface-2 text-xs font-medium text-text-2 @min-[34rem]:grid"
        >
          {days.slice(0, 7).map((d) => (
            <span key={d} className="px-2 py-1.5">
              {weekday(d)}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-px @min-[34rem]:grid-cols-7">
          {days.map((day) => {
            const rows = byDay.get(day) ?? [];
            const other = !day.startsWith(month);
            const shown = whole.has(day) ? rows : rows.slice(0, IN_CELL);
            const left = rows.length - shown.length;
            // The list of days leaves out those with nothing on them, except today.
            const quiet = other || (rows.length === 0 && day !== today);
            return (
              <div
                key={day}
                role="group"
                aria-label={longDay(day)}
                aria-current={day === today ? "date" : undefined}
                data-day={day}
                className={cn(
                  "group/day min-w-0 content-start gap-1 border-b border-border py-2 @min-[34rem]:grid @min-[34rem]:min-h-24 @min-[34rem]:border-0 @min-[34rem]:p-1.5",
                  day >= last && "@min-[34rem]:border-b-0",
                  quiet ? "hidden" : "grid",
                  over === day
                    ? "bg-hover outline-2 -outline-offset-2 outline-text"
                    : other
                      ? "bg-surface-2"
                      : "bg-surface",
                )}
                {...dropOn(day)}
              >
                <div className="flex min-h-6 items-center gap-1 text-sm tabular-nums text-text-2">
                  <span
                    className={cn(
                      "grid h-6 min-w-6 place-items-center rounded-full px-1",
                      day === today && "bg-primary font-strong text-on-primary",
                    )}
                  >
                    {Number(day.slice(8))}
                  </span>
                  <span className="@min-[34rem]:sr-only">{weekday(day)}</span>
                  {readOnly ? null : (
                    <Button
                      variant="plain"
                      size="icon"
                      aria-label={t.rows.newOn(longDay(day))}
                      className="ml-auto min-h-6 min-w-6 text-text-2 opacity-0 hover:bg-hover hover:text-text focus-visible:opacity-100 group-hover/day:opacity-100 touch:opacity-100"
                      onClick={() => setAdding(day)}
                    >
                      <PlusIcon size={14} />
                    </Button>
                  )}
                </div>
                {chips(shown)}
                {left > 0 ? (
                  <Button
                    variant="plain"
                    className="justify-self-start text-xs"
                    aria-label={t.calendar.moreOn(left, longDay(day))}
                    onClick={() => setWhole(new Set([...whole, day]))}
                  >
                    {t.calendar.more(left)}
                  </Button>
                ) : null}
                {adding === day ? (
                  <RowField
                    label={t.rows.newOn(longDay(day))}
                    values={{ [column.id]: day }}
                    onClose={() => setAdding(null)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      {inMonth ? null : <p className="text-sm text-text-2 @min-[34rem]:sr-only">{t.calendar.empty}</p>}
      {more > 0 ? <p className="text-sm text-text-2">{t.calendar.tooMany(more)}</p> : null}
      <section
        aria-label={t.calendar.undated(column.name)}
        data-day=""
        className={cn(
          "grid gap-2 rounded-md bg-surface-2 p-2",
          over === "none" && "outline-2 -outline-offset-2 outline-text",
        )}
        {...dropOn(null)}
      >
        <h3 className="flex min-h-7 items-center gap-2 px-1 font-sans text-sm font-medium">
          {t.calendar.undated(column.name)}
          <span className="text-xs font-normal tabular-nums text-text-2">
            {Math.max(undatedTotal, undated.length)}
          </span>
        </h3>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-1.5 empty:hidden">
          {chips(undated)}
        </div>
        {undatedTotal > undated.length ? (
          <p className="px-1 text-sm text-text-2">{t.calendar.more(undatedTotal - undated.length)}</p>
        ) : null}
        <AddRow label={t.rows.new} className="justify-self-start" />
      </section>
    </div>
  );
}

/** A row on its day. It opens a small panel with its values and its day, so no mouse is needed to move it. */
function Chip({
  row,
  column,
  columns,
  open,
  onOpen,
  dragged,
  onDrag,
}: {
  row: TableRow;
  column: Column;
  columns: Column[];
  open: boolean;
  onOpen: (open: boolean) => void;
  dragged: boolean;
  onDrag?: (on: boolean) => void;
}) {
  const { state, today, go } = useTable();
  const title = row.title || t.rows.untitled;
  const filled = columns.filter((c) => c.id !== column.id && cellWords(c, row, state.names, today) !== "");
  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-row={row.id}
          draggable={onDrag !== undefined}
          className={cn(
            "min-h-6 w-full min-w-0 rounded-md bg-surface px-2 py-1 text-left text-xs text-text shadow-card hover:bg-hover touch:min-h-tap touch:text-sm",
            onDrag && "cursor-grab",
            dragged && "opacity-50",
          )}
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", row.title);
            onDrag?.(true);
          }}
          onDragEnd={() => onDrag?.(false)}
        >
          <span className="line-clamp-2 [overflow-wrap:anywhere]">{title}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={title} className="w-[min(20rem,calc(100vw-1.5rem))]">
        <div className="grid gap-3 overflow-y-auto p-3 text-sm">
          <p className="font-strong [overflow-wrap:anywhere]">{title}</p>
          {onDrag ? <DayField row={row} column={column} /> : null}
          {filled.length > 0 ? (
            <dl className="m-0 grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-1.5">
              {filled.map((c) => (
                <div key={c.id} className="contents">
                  <dt className="text-text-2 [overflow-wrap:anywhere]">{c.name}</dt>
                  <dd className="m-0 min-w-0">
                    <CellShow column={c} row={row} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          <Button className="justify-self-start" onClick={() => go(`/docs/${row.id}`)}>
            {t.rows.open}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function DayField({ row, column }: { row: TableRow; column: Column }) {
  const { set } = useTable();
  const now = (row.values[column.id] as string | undefined) ?? "";
  const [day, setDay] = useState(now);
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(() => {});
  latest.current = () => {
    waiting.current = null;
    if (day !== now) void set(row, { values: { [column.id]: day || null } });
  };
  // A day that is typed changes with every key. It counts when the last one was pressed.
  useEffect(
    () => () => {
      if (!waiting.current) return;
      clearTimeout(waiting.current);
      latest.current();
    },
    [],
  );
  return (
    <label className="grid gap-1">
      <span>{column.name}</span>
      <Input
        type="date"
        value={day}
        onChange={(e) => {
          setDay(e.target.value);
          if (waiting.current) clearTimeout(waiting.current);
          waiting.current = setTimeout(() => latest.current(), 700);
        }}
      />
    </label>
  );
}
