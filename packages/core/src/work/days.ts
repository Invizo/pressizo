/** Days of tasks, for the pages and the server alike. A day is "2027-01-15"; no clock and no zone in here. */

export const PRIORITIES = ["urgent", "high", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const isPriority = (value: unknown): value is Priority =>
  (PRIORITIES as readonly unknown[]).includes(value);

export const REPEAT_UNITS = ["day", "week", "month"] as const;
export type Repeat = { every: number; unit: (typeof REPEAT_UNITS)[number] };
/** Of days, weeks or months. */
export const REPEAT_MOST = 365;
export const isRepeat = (value: unknown): value is Repeat => {
  const { every, unit } = (value ?? {}) as Partial<Repeat>;
  return (
    Number.isInteger(every) &&
    every! >= 1 &&
    every! <= REPEAT_MOST &&
    (REPEAT_UNITS as readonly unknown[]).includes(unit)
  );
};

const MS = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A real day between 2000 and 2999, or false. */
export const isDay = (value: unknown): value is string =>
  typeof value === "string" &&
  /^2\d{3}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(at(value)) &&
  day(at(value)) === value;

export const addDays = (from: string, n: number): string => day(at(from) + n * MS);
export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / MS);
export const dayOfMonth = (value: string): number => Number(value.slice(8));

/** So many months later, on this day of the month, or on the last one of a shorter month. */
function addMonths(from: string, n: number, wanted: number): string {
  const [y, m] = from.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return day(Date.UTC(y, m - 1 + n, Math.min(wanted, last)));
}

/**
 * The day after `due` for a task that comes again. It is counted from the day before and not from today, so what is due
 * on Mondays stays on Mondays when it is done late. A day that has passed is stepped over.
 */
export function nextDue(
  due: string,
  { every, unit }: Repeat,
  today: string,
  wanted = dayOfMonth(due),
): string {
  if (unit === "month") {
    for (let n = every; ; n += every) {
      const next = addMonths(due, n, wanted);
      if (next >= today) return next;
    }
  }
  const step = unit === "week" ? every * 7 : every;
  const missed = Math.max(0, daysBetween(due, today));
  return addDays(due, step * Math.max(1, Math.ceil(missed / step)));
}

/** A task that waits for another comes up this many days before its own day. */
export const WAITING_SHOWS = 2;

export const BUCKETS = ["late", "today", "next", "none"] as const;
export type Bucket = (typeof BUCKETS)[number];
export const bucketOf = (due: string | null, today: string): Bucket =>
  due === null ? "none" : due < today ? "late" : due === today ? "today" : "next";
