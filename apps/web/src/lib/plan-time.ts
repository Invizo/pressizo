import { formatInZone } from "@studio/core/blog/time";
import { timeZone } from "./time-zone";

/** A moment for people reading the plan: "Sun 14 March 2027, 09:00 (Europe/Berlin)". */
export async function planMoment(at: Date): Promise<string> {
  const zone = await timeZone();
  return `${formatInZone(at, zone, "EEE d MMMM yyyy, HH:mm")} (${zone})`;
}
