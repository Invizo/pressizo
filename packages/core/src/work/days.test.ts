import { describe, expect, it } from "vitest";
import { addDays, bucketOf, daysBetween, isDay, isRepeat, nextDue } from "./days";
import { landing, STATE_SETS } from "./states";

const week = { every: 1, unit: "week" } as const;
const month = { every: 1, unit: "month" } as const;

describe("days of tasks", () => {
  it("knows a day that exists", () => {
    expect(isDay("2028-02-29")).toBe(true);
    for (const bad of ["2027-02-29", "2027-13-01", "27-01-01", "2027-1-1", "1999-01-01", "", null, 5])
      expect(isDay(bad)).toBe(false);
  });

  it("counts over the end of a month and the days when clocks change", () => {
    expect(addDays("2027-02-27", 2)).toBe("2027-03-01");
    // Europe turns its clocks on 28 March and 31 October 2027.
    expect(addDays("2027-03-27", 2)).toBe("2027-03-29");
    expect(daysBetween("2027-10-30", "2027-11-01")).toBe(2);
    expect(daysBetween("2027-11-01", "2027-10-30")).toBe(-2);
  });

  it("puts a day where My tasks shows it", () => {
    expect(["2027-01-14", "2027-01-15", "2027-01-16", null].map((d) => bucketOf(d, "2027-01-15"))).toEqual([
      "late",
      "today",
      "next",
      "none",
    ]);
  });
});

describe("the next day of a task that comes again", () => {
  it("stays on Mondays when it is done late, early or in time", () => {
    // 2027-01-11 is a Monday.
    for (const today of ["2027-01-08", "2027-01-11", "2027-01-13", "2027-01-18"])
      expect(nextDue("2027-01-11", week, today)).toBe("2027-01-18");
  });

  it("steps over what has passed", () => {
    expect(nextDue("2027-01-11", week, "2027-02-03")).toBe("2027-02-08");
    expect(nextDue("2027-01-11", { every: 3, unit: "day" }, "2027-01-20")).toBe("2027-01-20");
    expect(nextDue("2026-01-31", month, "2027-02-10", 31)).toBe("2027-02-28");
  });

  it("comes back to the end of a longer month", () => {
    const days = ["2027-01-31"];
    for (let i = 0; i < 4; i++) days.push(nextDue(days.at(-1)!, month, "2027-01-01", 31));
    expect(days).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(nextDue("2027-11-30", { every: 3, unit: "month" }, "2027-11-30")).toBe("2028-02-29");
  });

  it("takes only whole numbers of days, weeks or months", () => {
    expect(isRepeat({ every: 14, unit: "day" })).toBe(true);
    for (const bad of [
      { every: 0, unit: "day" },
      { every: 1.5, unit: "week" },
      { every: 1, unit: "year" },
      null,
    ])
      expect(isRepeat(bad)).toBe(false);
  });
});

describe("states", () => {
  it("land at the one before that stays, or at the first", () => {
    expect(landing(["a", "b", "c", "done"], ["a", "done"], "c")).toBe("a");
    expect(landing(["a", "b", "c", "done"], ["b", "c", "done"], "a")).toBe("b");
    expect(landing(["a", "b", "done"], ["new", "done"], "b")).toBe("new");
  });

  it("start with sets that end with what is done", () => {
    for (const set of Object.values(STATE_SETS)) expect(set.at(-1)).toBe("Done");
  });
});
