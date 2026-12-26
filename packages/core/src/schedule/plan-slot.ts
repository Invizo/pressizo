import { dayIn, firstFreeSlotOnDay, nextFreeSlot, slotMoment } from "./slots";

export type PlanSlotInput = {
  now: Date;
  /** The planned day, or the 1st of the planned month when no day is fixed; null without a date. */
  plannedOn: string | null;
  plannedExact: boolean;
  slots: readonly string[];
  zone: string;
  taken: readonly Date[];
};

/**
 * The time "Automatic" gives a post made from a planned idea: the first free posting time of its day, else of its
 * month, else the next one there is. null when that day or month has no free time left, because a post must not
 * quietly move out of the period it was planned for.
 */
export function planSlot({ now, plannedOn, plannedExact, slots, zone, taken }: PlanSlotInput): Date | null {
  if (!plannedOn) return nextFreeSlot({ now, slots, zone, taken });
  if (plannedExact) return firstFreeSlotOnDay({ now, day: plannedOn, slots, zone, taken });
  const from = new Date(slotMoment(plannedOn, "00:00", zone).getTime() - 1);
  const found = nextFreeSlot({ now, from, slots, zone, taken });
  return found && dayIn(found, zone).slice(0, 7) === plannedOn.slice(0, 7) ? found : null;
}
