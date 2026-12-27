/** The content plan works in calendar months, written "yyyy-MM". Arithmetic on them never touches a time zone. */
export type PlanView = "stages" | "board" | "list" | "year";
export const PLAN_VIEWS: readonly PlanView[] = ["stages", "board", "list", "year"];

/** The view a link asks for. The stages are the standard one; links to the old quarter and month views get months. */
export const parseView = (value: string | null | undefined): PlanView =>
  PLAN_VIEWS.find((v) => v === value) ?? (value === "quarter" || value === "month" ? "board" : "stages");

const MONTH = /^(20\d{2})-(0[1-9]|1[0-2])$/;
const DAY = /^(20\d{2})-(0[1-9]|1[0-2])-(\d{2})$/;

export function parseMonth(value: string | null | undefined): string | null {
  return value && MONTH.test(value) ? value : null;
}

/** Months counted from year 0, so a step is an addition. */
const toIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const fromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

/** The months and the list show a quarter. The stages show every idea, and keep a quarter for the way back. */
const LENGTH: Record<PlanView, number> = { stages: 3, board: 3, list: 3, year: 12 };

/** Every month of the quarter or year that `anchor` is in, first to last. */
export function periodMonths(view: PlanView, anchor: string): string[] {
  const size = LENGTH[view];
  const start = toIndex(anchor) - (toIndex(anchor) % size);
  return Array.from({ length: size }, (_, i) => fromIndex(start + i));
}

export const shiftPeriod = (view: PlanView, anchor: string, dir: -1 | 1): string =>
  fromIndex(toIndex(anchor) + dir * LENGTH[view]);

const name = (month: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));

export const monthTitle = (month: string) => name(month, { month: "long", year: "numeric" });
export const monthName = (month: string) => name(month, { month: "long" });

export function periodTitle(view: PlanView, anchor: string): string {
  const year = anchor.slice(0, 4);
  if (view === "year") return year;
  return `Q${Math.floor((Number(anchor.slice(5, 7)) - 1) / 3) + 1} ${year}`;
}

/** The days of a month, written "yyyy-MM-dd". */
export function monthDays(month: string): string[] {
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** "Sun 14" for a day "2027-03-14". */
export const dayTitle = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(",", "");

export type Planned = { on: string; exact: boolean };

/** "2027-03" (some time that month) or "2027-03-14" (that day). null when it is neither, or not a real date. */
export function parsePlanned(value: string): Planned | null {
  if (MONTH.test(value)) return { on: `${value}-01`, exact: false };
  if (!DAY.test(value)) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
    ? { on: value, exact: true }
    : null;
}

/** True when the planned month ended, or the planned day was over, before `today` ("2027-03-14"). */
export const isPast = (planned: Planned, today: string): boolean =>
  planned.exact ? planned.on < today : planned.on.slice(0, 7) < today.slice(0, 7);

export type PlannedFields = { plannedOn: string | null; plannedExact: boolean };

export function plannedText(row: PlannedFields): string | null {
  if (!row.plannedOn) return null;
  return row.plannedExact ? row.plannedOn : row.plannedOn.slice(0, 7);
}

/** How many months can be planned, the current one included. */
const MONTHS_TO_PLAN = 24;

/** The months to choose from, wherever one is chosen: two years from `first` on, plus those already chosen. */
export function monthOptions(first: string, ...chosen: string[]): string[] {
  const start = toIndex(first);
  const months = Array.from({ length: MONTHS_TO_PLAN }, (_, i) => fromIndex(start + i));
  return [...new Set([...months, ...chosen])].sort();
}

/**
 * What an idea can be planned for in a month: its days from `today` on, and any day of it. Of a month that has passed
 * only `stored` is left, what the idea already has, so the rest of an old idea can still be changed.
 */
export function dayOptions(
  month: string,
  today: string,
  stored: string | null,
): { anyDay: boolean; days: string[] } {
  return {
    anyDay: month >= today.slice(0, 7) || stored === month,
    days: monthDays(month).filter((day) => day >= today || day === stored),
  };
}

export type Plan<T> = {
  months: { month: string; ideas: T[] }[];
  unplanned: T[];
  /** Ideas in this period. */
  count: number;
  /** Ideas planned for a month outside this period. */
  elsewhere: number;
  /** The nearest month with such an idea, before and after this period. */
  before: string | null;
  after: string | null;
};

/** Sorts ideas into the months of a period. In a month: fixed days in order, then ideas with no fixed day. */
export function arrangePlan<T extends PlannedFields>(
  ideas: readonly T[],
  view: PlanView,
  anchor: string,
): Plan<T> {
  const months = periodMonths(view, anchor).map((month) => ({ month, ideas: [] as T[] }));
  const byMonth = new Map(months.map((m) => [m.month, m.ideas]));
  const unplanned: T[] = [];
  const outside: string[] = [];
  for (const idea of ideas) {
    if (!idea.plannedOn) unplanned.push(idea);
    else {
      const month = idea.plannedOn.slice(0, 7);
      const list = byMonth.get(month);
      if (list) list.push(idea);
      else outside.push(month);
    }
  }
  outside.sort();
  const first = months[0]!.month;
  for (const m of months)
    m.ideas.sort((a, b) =>
      a.plannedExact !== b.plannedExact
        ? a.plannedExact
          ? -1
          : 1
        : a.plannedExact
          ? a.plannedOn!.localeCompare(b.plannedOn!)
          : 0,
    );
  return {
    months,
    unplanned,
    count: ideas.length - unplanned.length - outside.length,
    elsewhere: outside.length,
    before: outside.findLast((month) => month < first) ?? null,
    after: outside.find((month) => month > first) ?? null,
  };
}
