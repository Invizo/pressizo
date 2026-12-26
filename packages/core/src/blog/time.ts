import { format } from "date-fns";
import { TZDate, tz } from "@date-fns/tz";

/** Today's date (YYYY-MM-DD) as people in the workspace time zone count it. */
export const todayIn = (zone: string, now: Date = new Date()): string =>
  format(now, "yyyy-MM-dd", { in: tz(zone) });

/** A moment written in the workspace time zone, for people: "21 Dec 2027, 09:00". */
export const formatInZone = (date: Date, zone: string, pattern = "d MMM yyyy, HH:mm"): string =>
  format(date, pattern, { in: tz(zone) });

/** The value a datetime-local field holds for a moment, in the workspace time zone. */
export const toLocalInput = (date: Date, zone: string): string =>
  format(date, "yyyy-MM-dd'T'HH:mm", { in: tz(zone) });

/**
 * "2027-12-21T09:00" read as wall clock time in the zone, as a real moment. null when it is not a real time
 * (or falls in the hour a clock change skips).
 */
export function fromLocalInput(local: string, zone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const z = new TZDate(y, mo - 1, d, h, mi, 0, zone);
  if (z.getFullYear() !== y || z.getMonth() !== mo - 1 || z.getDate() !== d || z.getHours() !== h)
    return null;
  return new Date(z.getTime());
}
