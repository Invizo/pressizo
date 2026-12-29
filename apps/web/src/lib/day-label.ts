import { formatInZone } from "@studio/core/blog/time";

/** Words for a day without a clock, "2027-01-15". Read at noon UTC, so no zone moves it. */
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

/** "Thu 24 Dec", with the year when it is another one than now. */
export const dayLabel = (day: string, today: string): string =>
  formatInZone(noon(day), "UTC", day.slice(0, 4) === today.slice(0, 4) ? "EEE d MMM" : "EEE d MMM yyyy");
export const longDay = (day: string): string => formatInZone(noon(day), "UTC", "EEEE d MMMM yyyy");
