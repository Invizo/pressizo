/** An item that comes due while nothing was publishing is still sent if it is no more than this late. */
export const MISSED_AFTER_MS = 6 * 3600_000;

/** True when an item due at `due` is too late to publish at `now`: it becomes "Missed" for a member to reschedule. */
export const isTooLate = (due: Date, now: Date): boolean => now.getTime() - due.getTime() > MISSED_AFTER_MS;

/** "20 minutes late", "1 hour 30 minutes late"; anything under a minute counts as on time. */
export function lateText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "on time";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts = [
    h > 0 ? `${h} hour${h === 1 ? "" : "s"}` : "",
    m > 0 ? `${m} minute${m === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return `${parts.join(" ")} late`;
}
