import { describe, expect, it } from "vitest";
import { isTooLate, lateText, MISSED_AFTER_MS } from "./missed";

const due = new Date("2027-01-11T08:00:00.000Z");
const later = (ms: number) => new Date(due.getTime() + ms);

describe("missed after downtime", () => {
  it("is 6 hours", () => expect(MISSED_AFTER_MS).toBe(6 * 3600_000));
  it("an item 20 minutes late is still published", () =>
    expect(isTooLate(due, later(20 * 60_000))).toBe(false));
  it("exactly 6 hours late is still published, one second more is missed", () => {
    expect(isTooLate(due, later(MISSED_AFTER_MS))).toBe(false);
    expect(isTooLate(due, later(MISSED_AFTER_MS + 1000))).toBe(true);
  });
  it("an item that is not late is never too late", () =>
    expect(isTooLate(due, new Date(due.getTime() - 1000))).toBe(false));
  it("says how late in plain words", () => {
    expect(lateText(0)).toBe("on time");
    expect(lateText(45)).toBe("on time");
    expect(lateText(60)).toBe("1 minute late");
    expect(lateText(1200)).toBe("20 minutes late");
    expect(lateText(3600)).toBe("1 hour late");
    expect(lateText(5400)).toBe("1 hour 30 minutes late");
    expect(lateText(7200)).toBe("2 hours late");
  });
});
