import { describe, expect, it } from "vitest";
import { PERIODS, periodDays, periodOf } from "./periods";

describe("periods of the activity filter", () => {
  it("turn into days, counted from the workspace's day", () => {
    expect(periodDays("today", "2026-12-24")).toEqual({ from: "2026-12-24" });
    expect(periodDays("yesterday", "2027-01-01")).toEqual({ from: "2026-12-31", to: "2026-12-31" });
    expect(periodDays("last7", "2026-12-24")).toEqual({ from: "2026-12-18" });
    expect(periodDays("last30", "2026-12-24")).toEqual({ from: "2026-11-25" });
    expect(periodDays("thisMonth", "2026-12-24")).toEqual({ from: "2026-12-01" });
    expect(periodDays("lastMonth", "2027-01-15")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodDays("lastMonth", "2028-03-31")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("are recognised again from the days in the address", () => {
    for (const period of PERIODS)
      expect(periodOf(periodDays(period, "2026-12-24"), "2026-12-24")).toBe(period);
    expect(periodOf({}, "2026-12-24")).toBe("any");
    expect(periodOf({ from: "2026-12-03", to: "2026-12-05" }, "2026-12-24")).toBe("custom");
    expect(periodOf({ to: "2026-12-05" }, "2026-12-24")).toBe("custom");
  });

  it("on the first of a month, today and this month are the same days and read as today", () => {
    expect(periodOf(periodDays("thisMonth", "2026-12-01"), "2026-12-01")).toBe("today");
  });
});
