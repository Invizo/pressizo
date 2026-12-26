import { describe, expect, it } from "vitest";
import { addDays, monthGrid, moveTarget, parseDay, rangeOf, shiftAnchor, weekDays } from "./days";

const ZONE = "Europe/Berlin";

describe("calendar days", () => {
  it("lays a month out in whole weeks starting on Monday", () => {
    const grid = monthGrid("2026-12-23");
    expect(grid[0]).toBe("2026-11-30");
    expect(grid.at(-1)).toBe("2027-01-03");
    expect(grid.length % 7).toBe(0);
    expect(grid).toContain("2026-12-23");
  });

  it("gives the Monday to Sunday week of a day", () => {
    expect(weekDays("2026-12-23")).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
    ]);
  });

  it("steps by a month or a week and keeps the date real", () => {
    expect(shiftAnchor("month", "2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftAnchor("month", "2026-12-23", -1)).toBe("2026-11-01");
    expect(shiftAnchor("week", "2026-12-23", 1)).toBe("2026-12-30");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("rejects dates that are not real days", () => {
    expect(parseDay("2026-02-30")).toBeNull();
    expect(parseDay("tomorrow")).toBeNull();
    expect(parseDay("2026-12-23")).toBe("2026-12-23");
  });

  it("turns a list of days into a range in the zone, end exclusive", () => {
    const r = rangeOf(["2026-12-21", "2026-12-27"], ZONE);
    expect(r.from.toISOString()).toBe("2026-12-20T23:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-12-27T23:00:00.000Z");
  });

  it("keeps the wall clock time when a post moves to another day", () => {
    const tuesday = new Date("2026-12-22T08:00:00.000Z"); // 09:00 in Berlin
    expect(moveTarget(tuesday, "2026-12-25", ZONE)?.toISOString()).toBe("2026-12-25T08:00:00.000Z");
  });

  it("keeps 09:00 local across a clock change", () => {
    const before = new Date("2027-03-26T08:00:00.000Z"); // 09:00 CET
    expect(moveTarget(before, "2027-03-29", ZONE)?.toISOString()).toBe("2027-03-29T07:00:00.000Z"); // 09:00 CEST
  });

  it("takes a chosen time instead when one is given, and refuses a time that does not exist", () => {
    const at = new Date("2026-12-22T08:00:00.000Z");
    expect(moveTarget(at, "2026-12-25", ZONE, "17:00")?.toISOString()).toBe("2026-12-25T16:00:00.000Z");
    expect(moveTarget(at, "2027-03-28", ZONE, "02:30")).toBeNull();
    expect(moveTarget(at, "nope", ZONE)).toBeNull();
    expect(moveTarget(at, "2026-12-25", ZONE, "25:00")).toBeNull();
  });
});
