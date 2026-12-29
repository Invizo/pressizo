import { addDays } from "./names";

/** Days somebody means with a few letters after "@": "tom", "friday", "3 jan", "2027-01-04". */

const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const real = (year: number, month: number, day: number): string | null => {
  const text = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = new Date(`${text}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : null;
};

export function daysFor(typed: string, today: string): string[] {
  const words = typed.trim().toLowerCase();
  if (!words) return [today, addDays(today, 1)];
  const near: [string, number][] = [
    ["today", 0],
    ["tomorrow", 1],
    ["yesterday", -1],
  ];
  const found = near.filter(([name]) => name.startsWith(words)).map(([, days]) => addDays(today, days));
  if (words.length >= 2) {
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    // The next day with this name, never today itself: that one is offered as today.
    for (const [at, name] of WEEK.entries())
      if (name.startsWith(words)) found.push(addDays(today, ((at - weekday + 6) % 7) + 1));
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(words);
  if (iso) found.push(...[real(+iso[1]!, +iso[2]!, +iso[3]!)].filter((d) => d !== null));
  const written =
    /^(\d{1,2})\.?\s+([a-z]{3,})(?:\s+(\d{4}))?$/.exec(words) ??
    /^([a-z]{3,})\s+(\d{1,2})(?:\s+(\d{4}))?$/.exec(words);
  if (written) {
    const dayFirst = /^\d/.test(words);
    const day = Number(written[dayFirst ? 1 : 2]);
    const name = written[dayFirst ? 2 : 1]!;
    const month = MONTHS.findIndex((m) => m.startsWith(name)) + 1;
    if (month > 0) {
      const year = Number(written[3] ?? today.slice(0, 4));
      const day1 = real(year, month, day);
      // Without a year the next one is meant, except for a day that has just passed.
      const next =
        !written[3] && day1 !== null && day1 < addDays(today, -60) ? real(year + 1, month, day) : day1;
      if (next) found.push(next);
    }
  }
  return [...new Set(found)];
}
