/** The arithmetic of the Home charts, apart from the drawing so it can be tested. Days are "yyyy-MM-dd" strings. */

// Written out, because the server and a browser may shorten September differently and the page would then flicker.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "21 Jun", or "21 Jun 2026" with the year. */
export function dayLabel(day: string, year = false): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ""}`;
}

/** "25 Nov to 25 Dec 2026"; both years where they differ. */
export const dayRange = (from: string, to: string): string =>
  `${dayLabel(from, from.slice(0, 4) !== to.slice(0, 4))} to ${dayLabel(to, true)}`;

/** The marks of a value axis: whole numbers in even steps of 1, 2 or 5, holding every value and zero. */
export function axisTicks(values: readonly number[]): number[] {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const raw = Math.max(hi - lo, 2) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!,
  );
  const first = Math.floor(lo / step);
  const last = Math.max(Math.ceil(hi / step), first + 2);
  // Adding 0 turns -0 into 0.
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step + 0);
}

/** "8,000", and "12K" once the axis reaches ten thousand. */
export function axisLabel(value: number, top: number): string {
  if (top >= 1_000_000) return `${value / 1_000_000}M`;
  if (top >= 10_000) return `${value / 1000}K`;
  return value.toLocaleString("en-GB");
}

/** Which days get a label: every `dense`th where there is room, every `sparse`th on a phone, always the last. */
export function labelledDays(count: number): { index: number; sparse: boolean }[] {
  const [dense, sparse] = count <= 8 ? [1, 2] : count <= 31 ? [3, 9] : [7, 28];
  return Array.from({ length: count }, (_, i) => i)
    .filter((i) => (count - 1 - i) % dense === 0)
    .map((index) => ({ index, sparse: (count - 1 - index) % sparse === 0 }));
}

/** The runs of days that have a value. A line is drawn through each run and never across a gap. */
export function runsOf(values: readonly (number | null)[]): { index: number; value: number }[][] {
  const runs: { index: number; value: number }[][] = [];
  values.forEach((value, index) => {
    if (value === null) return;
    const run = runs.at(-1);
    if (run && run.at(-1)!.index === index - 1) run.push({ index, value });
    else runs.push([{ index, value }]);
  });
  return runs;
}
