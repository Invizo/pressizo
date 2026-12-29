import { addDays, daysBetween, type Repeat } from "@studio/core/work/days";
import { dayLabel } from "./day-label";
import { workText as t } from "./work-text";

/** How tasks look on the pages. Nothing here touches the page. */

/** What a service gives back, after the way through JSON: moments are texts. */
export type Sent<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? Sent<U>[]
    : T extends object
      ? { [K in keyof T]: Sent<T[K]> }
      : T;

export const LOOKS = ["list", "board", "line"] as const;
export type Look = (typeof LOOKS)[number];
/** The cookie with the look chosen last. The page of a project writes it and reads it. */
export const LOOK_COOKIE = "studio-task-look";
export const lookOf = (inAddress: string | undefined, remembered: string | undefined): Look =>
  LOOKS.find((l) => l === inAddress) ?? LOOKS.find((l) => l === remembered) ?? "list";

/** The filter for tasks that nobody has. */
export const NOBODY = "nobody";

/** "Today", "Tomorrow" or "Fri 22 Jan", and how many days an open task is late. */
export function dueWords(due: string, today: string, done: boolean): { day: string; late: number } {
  const away = daysBetween(today, due);
  return {
    day: away === 0 ? t.task.today : away === 1 ? t.task.tomorrow : dayLabel(due, today),
    late: done ? 0 : Math.max(0, -away),
  };
}

/** Minutes as the hours somebody types: 90 is "1.5". */
export const hoursOf = (minutes: number | null): string =>
  minutes === null ? "" : String(Math.round((minutes / 60) * 100) / 100);
/** "1.5", "1,5", "1:30" and "45 min" in minutes. Null: nothing written. Undefined: no number of hours. */
export function minutesOf(text: string): number | null | undefined {
  const clean = text.trim().toLowerCase();
  if (!clean) return null;
  const clock = /^(\d{1,4}):([0-5]\d)$/.exec(clean);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const short = /^(\d{1,5})\s*(?:min|minutes?|m)$/.exec(clean);
  if (short) return Number(short[1]);
  const hours = /^(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:h|hours?)?$/.exec(clean);
  return hours ? Math.round(Number(hours[1]!.replace(",", ".")) * 60) : undefined;
}
export const hoursWords = (minutes: number): string =>
  minutes < 60 ? `${minutes} min` : `${hoursOf(minutes)} h`;

/** The choices for a task that comes again. Every other one is a number of days, or came from a tool. */
export const REPEATS: readonly Repeat[] = [
  { every: 1, unit: "week" },
  { every: 2, unit: "week" },
  { every: 1, unit: "month" },
  { every: 3, unit: "month" },
  { every: 12, unit: "month" },
];
export const repeatKey = (repeat: Repeat | null): string => (repeat ? `${repeat.every} ${repeat.unit}` : "");
export function repeatOf(key: string): Repeat | null {
  const [every, unit] = key.split(" ");
  return unit ? { every: Number(every), unit: unit as Repeat["unit"] } : null;
}
export const repeatWords = (repeat: Repeat): string =>
  repeatKey(repeat) === "12 month" ? "Every year" : t.again.words(repeat);

/** The web addresses in a text, each once. A full stop or a bracket after one is not part of it. */
export function linksIn(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"]+/gi) ?? [];
  return [...new Set(found.map((link) => link.replace(/[.,;:!?'")\]}]+$/, "")))].filter((link) =>
    URL.canParse(link),
  );
}

/** Six weeks of the timeline. The first one is the week before `today`, moved by so many weeks. */
export const LINE_DAYS = 42;
export function lineFrom(today: string, weeks: number): string {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(today, weeks * 7 - weekday - 7);
}
export type Bar = { from: number; to: number };
/** Where the bar of a task stands, in days from the left and both included. Null: outside these weeks. */
export function barOf(task: { startsOn: string | null; dueOn: string | null }, from: string): Bar | null {
  if (!task.dueOn) return null;
  const end = daysBetween(from, task.dueOn);
  const start = daysBetween(from, task.startsOn ?? task.dueOn);
  if (end < 0 || start >= LINE_DAYS) return null;
  return { from: Math.max(0, start), to: Math.min(LINE_DAYS - 1, end) };
}
