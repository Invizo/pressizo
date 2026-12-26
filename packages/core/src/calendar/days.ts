import { fromLocalInput, formatInZone } from "../blog/time";
import { slotMoment } from "../schedule/slots";

/** Calendar days are plain "yyyy-MM-dd" strings; date arithmetic on them never touches a time zone. */
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDay(value: string | null | undefined): string | null {
  const m = DAY.exec(value ?? "");
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value ? (value as string) : null;
}

const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);
const text = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return text(d);
}

/** 0 for Monday ... 6 for Sunday. */
const weekdayIndex = (day: string) => (utc(day).getUTCDay() + 6) % 7;

export const weekDays = (anchor: string): string[] => {
  const start = addDays(anchor, -weekdayIndex(anchor));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
};

/** The whole weeks that cover the month of `anchor`, Monday first. */
export function monthGrid(anchor: string): string[] {
  const first = `${anchor.slice(0, 7)}-01`;
  const next = utc(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const last = addDays(text(next), -1);
  const start = addDays(first, -weekdayIndex(first));
  const end = addDays(last, 6 - weekdayIndex(last));
  const days: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  return days;
}

export type CalendarView = "month" | "week";

/** The anchor for the previous (-1) or next (1) month or week. A month step lands on the 1st. */
export function shiftAnchor(view: CalendarView, anchor: string, dir: -1 | 1): string {
  if (view === "week") return addDays(anchor, 7 * dir);
  const d = utc(`${anchor.slice(0, 7)}-01`);
  d.setUTCMonth(d.getUTCMonth() + dir);
  return text(d);
}

/** The moments that bound a run of days in the zone: from the start of the first, up to (not including) the day after the last. */
export function rangeOf(days: readonly string[], zone: string): { from: Date; to: Date } {
  return {
    from: slotMoment(days[0]!, "00:00", zone),
    to: slotMoment(addDays(days.at(-1)!, 1), "00:00", zone),
  };
}

/**
 * Where a post goes when it is moved to `day`: the same wall clock time (or `time`, "HH:mm") in the zone.
 * null when the day or time is not real, or the time falls in the hour a clock change skips.
 */
export function moveTarget(current: Date, day: string, zone: string, time?: string | null): Date | null {
  if (!parseDay(day)) return null;
  const clock = time && time !== "" ? time : formatInZone(current, zone, "HH:mm");
  return fromLocalInput(`${day}T${clock}`, zone);
}
