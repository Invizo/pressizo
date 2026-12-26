import type { Db } from "../db/client";
import { listWebsiteKeys, type KeyView } from "./keys";

const DAY_MS = 86_400_000;
/** So many refused requests within an hour are no accident: a website that asks too often, or a key in wrong hands. */
export const MANY_REFUSED = 100;
export const REMIND_DAYS = 30;

export const isBusy = (key: Pick<KeyView, "numbers">): boolean => key.numbers.refusedLastHour >= MANY_REFUSED;

/** A key nobody uses may end quietly. */
export const endsSoon = (key: Pick<KeyView, "expired" | "expiresAt" | "lastUsedAt">, now: Date): boolean =>
  !key.expired &&
  key.expiresAt.getTime() - now.getTime() <= REMIND_DAYS * DAY_MS &&
  key.lastUsedAt !== null &&
  now.getTime() - key.lastUsedAt.getTime() <= REMIND_DAYS * DAY_MS;

/** What an Owner should know about the keys of websites. */
export async function websiteAlerts(db: Db, now: Date): Promise<{ busy: KeyView[]; ending: KeyView[] }> {
  const keys = await listWebsiteKeys({ db, now: () => now });
  return { busy: keys.filter(isBusy), ending: keys.filter((k) => endsSoon(k, now)) };
}
