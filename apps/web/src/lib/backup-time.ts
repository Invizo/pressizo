import { formatInZone, todayIn } from "@studio/core/blog/time";

/** "Today, 03:30", or "24 December, 03:30" for a day further away, in the clock of the workspace. */
export function dayAndTime(date: Date, zone: string, now: Date): string {
  const day = todayIn(zone, date);
  const [y, m, d] = todayIn(zone, now).split("-").map(Number) as [number, number, number];
  const near = (offset: number) => new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
  const name =
    day === near(0)
      ? "Today"
      : day === near(-1)
        ? "Yesterday"
        : day === near(1)
          ? "Tomorrow"
          : formatInZone(date, zone, day.slice(0, 4) === String(y) ? "d MMMM" : "d MMMM yyyy");
  return `${name}, ${formatInZone(date, zone, "HH:mm")}`;
}

/** The same inside a sentence. */
export const inSentence = (text: string): string =>
  /^(Today|Yesterday|Tomorrow)/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;

export function ago(date: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  const [n, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 1440
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / 1440), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

export function duration(from: Date, to: Date): string {
  const seconds = Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

export function size(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  return bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
}
