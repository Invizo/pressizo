import type { Db } from "../db/client";
import { listWebsiteKeys, type KeyView } from "./keys";
import { remindDays } from "./remind";

const DAY_MS = 86_400_000;
/** So many refused requests within an hour are no accident: a website that asks too often, or a key in wrong hands. */
export const MANY_REFUSED = 100;
const IN_USE_DAYS = 30;

export const isBusy = (key: Pick<KeyView, "numbers">): boolean => key.numbers.refusedLastHour >= MANY_REFUSED;

/** A key nobody uses may end quietly, and one without a last day never ends by itself. */
export function endsSoon<K extends Pick<KeyView, "expired" | "createdAt" | "expiresAt" | "lastUsedAt">>(
  key: K,
  now: Date,
): key is K & { expiresAt: Date } {
  if (key.expired || !key.expiresAt || !key.lastUsedAt) return false;
  const days = (from: Date, to: Date) => (to.getTime() - from.getTime()) / DAY_MS;
  return (
    days(now, key.expiresAt) <= remindDays(days(key.createdAt, key.expiresAt)) &&
    days(key.lastUsedAt, now) <= IN_USE_DAYS
  );
}

/** What an Owner should know about the keys of websites. */
export async function websiteAlerts(
  db: Db,
  now: Date,
): Promise<{ busy: KeyView[]; ending: (KeyView & { expiresAt: Date })[] }> {
  const keys = await listWebsiteKeys({ db, now: () => now });
  return { busy: keys.filter(isBusy), ending: keys.filter((k) => endsSoon(k, now)) };
}
