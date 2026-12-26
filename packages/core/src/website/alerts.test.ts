import { describe, expect, it } from "vitest";
import { endsSoon, isBusy } from "./alerts";

const NOW = new Date("2027-01-10T08:00:00Z");
const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const key = (over: Partial<Parameters<typeof endsSoon>[0]> = {}) => ({
  expired: false,
  expiresAt: inDays(30),
  lastUsedAt: inDays(-30),
  ...over,
});

describe("reminders about website keys", () => {
  it("start 30 days before the last day of a key that was used within 30 days", () => {
    expect(endsSoon(key(), NOW)).toBe(true);
    expect(endsSoon(key({ expiresAt: inDays(30.01) }), NOW)).toBe(false);
    expect(endsSoon(key({ lastUsedAt: inDays(-30.01) }), NOW)).toBe(false);
    expect(endsSoon(key({ lastUsedAt: null }), NOW)).toBe(false);
    expect(endsSoon(key({ expired: true, expiresAt: inDays(-1) }), NOW)).toBe(false);
  });
  it("start with 100 refused requests within an hour", () => {
    const numbers = { answered: 0, refused: 500, refusedLastHour: 99 };
    expect(isBusy({ numbers })).toBe(false);
    expect(isBusy({ numbers: { ...numbers, refusedLastHour: 100 } })).toBe(true);
  });
});
