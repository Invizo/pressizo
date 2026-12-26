import { addMonths, endOfMonth, format, parseISO, startOfMonth, subDays } from "date-fns";

/** The spans of days the date filter offers. The address holds the days, so a period is read back from them. */
export const PERIODS = ["today", "yesterday", "last7", "last30", "thisMonth", "lastMonth"] as const;
export type Period = (typeof PERIODS)[number];
export type Days = { from?: string; to?: string };

const day = (d: Date) => format(d, "yyyy-MM-dd");

/** The days of a period, both included. A period that runs until now has no last day, so new entries keep coming in. */
export function periodDays(period: Period, today: string): Days {
  const now = parseISO(today);
  switch (period) {
    case "today":
      return { from: today };
    case "yesterday": {
      const yesterday = day(subDays(now, 1));
      return { from: yesterday, to: yesterday };
    }
    case "last7":
      return { from: day(subDays(now, 6)) };
    case "last30":
      return { from: day(subDays(now, 29)) };
    case "thisMonth":
      return { from: day(startOfMonth(now)) };
    case "lastMonth": {
      const month = startOfMonth(addMonths(startOfMonth(now), -1));
      return { from: day(month), to: day(endOfMonth(month)) };
    }
  }
}

export function periodOf(days: Days, today: string): Period | "any" | "custom" {
  if (!days.from && !days.to) return "any";
  const same = PERIODS.find((period) => {
    const { from, to } = periodDays(period, today);
    return from === days.from && to === days.to;
  });
  return same ?? "custom";
}
