"use client";

import {
  Button,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Dialog,
  DialogClose,
  DialogContent,
  cn,
  controlClass,
} from "@studio/ui";
import { formatInZone, fromLocalInput, toLocalInput } from "@studio/core/blog/time";
import { NETWORK_NAMES } from "@studio/networks/media-limits";
import type { postingTimes, WeekSlot } from "@studio/networks/schedule/slots";
import { useEffect, useId, useState } from "react";
import { composeText as t } from "../../lib/compose-text";
import { useReaderTime } from "../../lib/reader-time";
import { NetworkMark } from "../accounts/network-mark";

/** The next free posting time, a time of one's own, or none: now, and for a member who may not schedule "you choose". */
export type When = { mode: "slot" | "time" | "now"; at: string };
export type PostingTimes = Awaited<ReturnType<typeof postingTimes>>;

export const whenLabel = (at: Date, zone: string) => formatInZone(at, zone, "EEE d MMM, HH:mm");

/** The posting times of the chosen accounts from a day on. Null while they are read, and "failed" when they could not be. */
export function usePostingTimes(accountIds: string[], from: string | null, postId: string | null) {
  const [times, setTimes] = useState<PostingTimes | "failed" | null>(null);
  const accounts = [...accountIds].sort().join(",");
  useEffect(() => {
    setTimes(null);
    if (!accounts) return;
    const stop = new AbortController();
    const query = new URLSearchParams({ accounts });
    if (from) query.set("from", from);
    if (postId) query.set("post", postId);
    // Several accounts are often chosen one after the other.
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/social/slots?${query}`, { signal: stop.signal });
        const data = (await res.json()) as PostingTimes;
        if (!stop.signal.aborted) setTimes(res.ok && Array.isArray(data.days) ? data : "failed");
      } catch {
        if (!stop.signal.aborted) setTimes("failed");
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [accounts, from, postId]);
  return times;
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayLabel = (day: string, pattern: string) => formatInZone(new Date(`${day}T12:00:00Z`), "UTC", pattern);

type Props = {
  value: When;
  onChange: (when: When) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountIds: string[];
  postId: string | null;
  /** For the choice "next free posting time": its moment, null when there is none, undefined while it is read. */
  next: Date | null | undefined;
  timeZone: string;
  canSchedule: boolean;
  /** Why the chosen time does not work. */
  problem: string | null;
};

/** The button that says when the post goes out, and the one question behind it. */
export function WhenChoice(props: Props) {
  const { value, open, onOpenChange, next, timeZone, canSchedule } = props;
  const at = value.mode === "time" ? fromLocalInput(value.at, timeZone) : null;
  const words =
    value.mode === "now"
      ? canSchedule
        ? t.when.now
        : t.when.open
      : value.mode === "time"
        ? at
          ? whenLabel(at, timeZone)
          : t.when.choose
        : next
          ? whenLabel(next, timeZone)
          : next === null
            ? t.when.choose
            : t.when.slot;
  return (
    <>
      <Button aria-haspopup="dialog" data-testid="when" onClick={() => onOpenChange(true)}>
        <span className="sr-only">{t.when.label}: </span>
        <span className="font-strong tabular-nums">{words}</span>
        <ChevronDownIcon size={14} />
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        {open ? <WhenDialog {...props} /> : null}
      </Dialog>
    </>
  );
}

function WhenDialog({ value, onChange, accountIds, postId, next, timeZone, canSchedule, problem }: Props) {
  const uid = useId();
  const today = toLocalInput(new Date(), timeZone).slice(0, 10);
  // The week that is shown starts with today, or with a week that holds the chosen time.
  const [week, setWeek] = useState(() => {
    const day = value.mode === "time" ? value.at.slice(0, 10) : "";
    if (!day || day <= today) return 0;
    return Math.floor((Date.parse(day) - Date.parse(today)) / (7 * 86_400_000));
  });
  const from = addDays(today, week * 7);
  const times = usePostingTimes(value.mode === "time" ? accountIds : [], from, postId);
  const shown =
    value.mode === "slot"
      ? next
        ? toLocalInput(next, timeZone)
        : ""
      : value.mode === "time"
        ? value.at
        : "";
  const theirs = useReaderTime(shown, timeZone);
  const typed = value.mode === "time" ? fromLocalInput(value.at, timeZone) : null;
  const passed = typed !== null && typed.getTime() <= Date.now();

  const option = (mode: When["mode"], label: string, side: string, disabled = false) => (
    <label className="grid min-h-tap cursor-pointer grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-3 rounded-md border border-border px-3 text-sm hover:bg-hover has-[:checked]:border-primary has-[:checked]:bg-nav-on has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-2">
      <input
        type="radio"
        name={`${uid}-when`}
        className="size-4"
        checked={value.mode === mode}
        disabled={disabled}
        onChange={() =>
          onChange({ mode, at: value.at || (mode === "time" && next ? toLocalInput(next, timeZone) : "") })
        }
      />
      <span className="font-medium">{label}</span>
      <span className="text-right text-text-2 tabular-nums">{side}</span>
    </label>
  );

  return (
    <DialogContent
      size="wide"
      title={t.when.title}
      footer={
        <DialogClose asChild>
          <Button variant="primary">{t.when.done}</Button>
        </DialogClose>
      }
    >
      <div className="grid gap-2" role="radiogroup" aria-label={t.when.title}>
        {option(
          "slot",
          t.when.slot,
          accountIds.length === 0
            ? ""
            : next
              ? whenLabel(next, timeZone)
              : next === null
                ? t.when.slotNone
                : "",
          next === null && accountIds.length > 0,
        )}
        {option("time", t.when.time, typed && !passed ? whenLabel(typed, timeZone) : "")}
        {value.mode === "time" ? (
          <div className="grid gap-3 py-1">
            {accountIds.length === 0 ? (
              <p className="text-sm text-text-2">{t.when.chooseAccount}</p>
            ) : (
              <Week
                from={from}
                times={times}
                chosen={typed}
                timeZone={timeZone}
                onEarlier={week > 0 ? () => setWeek(week - 1) : undefined}
                onLater={() => setWeek(week + 1)}
                onPick={(at) => onChange({ mode: "time", at: toLocalInput(at, timeZone) })}
              />
            )}
            <div className="grid gap-1">
              <label htmlFor={`${uid}-at`} className="text-sm">
                {t.scheduleLabel(timeZone)}
              </label>
              <input
                id={`${uid}-at`}
                type="datetime-local"
                value={value.at}
                min={`${today}T00:00`}
                aria-invalid={passed || undefined}
                aria-describedby={`${uid}-note`}
                onChange={(e) => onChange({ mode: "time", at: e.target.value })}
                className={cn(controlClass, "max-w-64")}
              />
            </div>
          </div>
        ) : null}
        {option(
          "now",
          canSchedule ? t.when.now : t.when.open,
          canSchedule ? t.when.nowSide : t.when.openSide,
        )}
      </div>
      <div id={`${uid}-note`} className="grid gap-1 text-xs text-text-2">
        {passed ? (
          <p role="alert" className="text-sm font-medium text-crit">
            {t.when.passed}
          </p>
        ) : problem ? (
          <p role="alert" className="text-sm font-medium text-crit">
            {problem}
          </p>
        ) : null}
        {theirs ? <p>{theirs}</p> : null}
        {!canSchedule ? <p>{t.when.wish}</p> : null}
        <p>{t.when.zone(timeZone)}</p>
      </div>
    </DialogContent>
  );
}

function Week({
  from,
  times,
  chosen,
  timeZone,
  onEarlier,
  onLater,
  onPick,
}: {
  from: string;
  times: PostingTimes | "failed" | null;
  chosen: Date | null;
  timeZone: string;
  onEarlier: (() => void) | undefined;
  onLater: () => void;
  onPick: (at: Date) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const slotsOf = (day: string): WeekSlot[] =>
    times && times !== "failed" ? (times.days.find((d) => d.day === day)?.slots ?? []) : [];
  const most = Math.max(0, ...days.map((d) => slotsOf(d).length));
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <Button size="icon" aria-label={t.when.earlier} disabled={!onEarlier} onClick={onEarlier}>
          <ChevronLeftIcon size={16} />
        </Button>
        <p aria-live="polite" className="text-sm font-strong tabular-nums">
          {dayLabel(days[0]!, "d MMM")} to {dayLabel(days[6]!, "d MMM")}
        </p>
        <Button size="icon" aria-label={t.when.later} onClick={onLater}>
          <ChevronRightIcon size={16} />
        </Button>
      </div>
      {times === "failed" ? <p className="text-sm text-text-2">{t.when.gridFailed}</p> : null}
      {times === "failed" ? null : (
        // The room for the times stays while another week is read, so nothing below it moves.
        <ul
          aria-label={t.when.grid}
          aria-busy={times === null}
          className="grid min-h-44 grid-cols-7 gap-1"
          data-testid="week"
        >
          {days.map((day) => (
            <li key={day} className="grid content-start gap-1">
              <p className="pb-0.5 text-center text-xs text-text-2">
                {dayLabel(day, "EEE")}
                <span className="block text-sm font-strong text-text tabular-nums">{dayLabel(day, "d")}</span>
              </p>
              {slotsOf(day).map((slot) => {
                const at = new Date(slot.at);
                const time = formatInZone(at, timeZone, "HH:mm");
                const names = slot.networks.map((n) => NETWORK_NAMES[n]);
                const on = chosen?.getTime() === at.getTime();
                return (
                  <button
                    key={slot.at}
                    type="button"
                    disabled={slot.state !== "free"}
                    aria-pressed={on}
                    aria-label={`${dayLabel(day, "EEEE d MMMM")}, ${time}${slot.state === "past" ? `, ${t.when.past}` : slot.state === "taken" ? `, ${t.when.taken(names)}` : ""}`}
                    title={slot.state === "taken" ? `${time}, ${t.when.taken(names)}` : undefined}
                    onClick={() => onPick(at)}
                    className="grid min-h-10 place-items-center rounded-md border border-border text-xs font-medium tabular-nums hover:enabled:border-input-border hover:enabled:bg-hover active:enabled:bg-pressed disabled:border-transparent disabled:bg-surface-2 disabled:font-normal disabled:text-text-2 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary aria-pressed:hover:enabled:bg-primary-hover touch:min-h-tap"
                  >
                    {slot.state === "taken" ? (
                      <span className="flex gap-0.5">
                        {slot.networks.slice(0, 3).map((n) => (
                          <NetworkMark key={n} network={n} size={12} />
                        ))}
                      </span>
                    ) : (
                      <span className={slot.state === "past" ? "line-through" : undefined}>{time}</span>
                    )}
                  </button>
                );
              })}
            </li>
          ))}
        </ul>
      )}
      {times === null ? <p className="text-xs text-text-2">{t.when.loading}</p> : null}
      {times && times !== "failed" ? (
        <p className="text-xs text-text-2">{most === 0 ? t.when.noTimes : t.when.gridHelp}</p>
      ) : null}
    </div>
  );
}
