import { describe, expect, it } from "vitest";
import {
  arrangePlan,
  dayOptions,
  dayTitle,
  isPast,
  monthDays,
  monthOptions,
  monthTitle,
  parseMonth,
  parsePlanned,
  parseView,
  periodMonths,
  periodTitle,
  plannedText,
  shiftPeriod,
} from "./periods";

describe("the months of a period", () => {
  it("lists all twelve months of the year, and three of the quarter on the board and in the list", () => {
    expect(periodMonths("year", "2027-05")).toHaveLength(12);
    expect(periodMonths("year", "2027-05")[0]).toBe("2027-01");
    expect(periodMonths("year", "2027-05").at(-1)).toBe("2027-12");
    expect(periodMonths("board", "2027-05")).toEqual(["2027-04", "2027-05", "2027-06"]);
    expect(periodMonths("board", "2027-12")).toEqual(["2027-10", "2027-11", "2027-12"]);
    expect(periodMonths("list", "2027-05")).toEqual(["2027-04", "2027-05", "2027-06"]);
  });

  it("steps one period back or forward, across the end of a year", () => {
    expect(shiftPeriod("board", "2026-12", 1)).toBe("2027-03");
    expect(shiftPeriod("board", "2027-02", -1)).toBe("2026-11");
    expect(shiftPeriod("year", "2027-02", -1)).toBe("2026-02");
  });

  it("names the period", () => {
    expect(periodTitle("year", "2027-05")).toBe("2027");
    expect(periodTitle("board", "2027-05")).toBe("Q2 2027");
    expect(periodTitle("list", "2027-12")).toBe("Q4 2027");
    expect(monthTitle("2026-12")).toBe("December 2026");
  });
});

describe("the view a link asks for", () => {
  it("is the stages unless the link names another one, and months for links from before the board", () => {
    for (const view of ["board", "list", "year"]) expect(parseView(view)).toBe(view);
    for (const old of ["quarter", "month"]) expect(parseView(old)).toBe("board");
    for (const other of [undefined, "", "nonsense"]) expect(parseView(other)).toBe("stages");
  });
});

describe("the days of a month", () => {
  it("knows how long each month is, and names a day", () => {
    expect(monthDays("2027-02")).toHaveLength(28);
    expect(monthDays("2028-02").at(-1)).toBe("2028-02-29");
    expect(monthDays("2027-12").at(-1)).toBe("2027-12-31");
    expect(dayTitle("2027-03-14")).toBe("Sun 14");
  });
});

describe("when an idea is planned", () => {
  it("reads a month, or a day in it, and refuses dates that do not exist", () => {
    expect(parsePlanned("2027-03")).toEqual({ on: "2027-03-01", exact: false });
    expect(parsePlanned("2027-03-14")).toEqual({ on: "2027-03-14", exact: true });
    for (const bad of ["2027-13", "2027-02-30", "March", "", "2027", "1027-01"])
      expect(parsePlanned(bad)).toBeNull();
    expect(parseMonth("2027-03")).toBe("2027-03");
    expect(parseMonth("2027-3")).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
  });

  it("writes it back the way it was given", () => {
    expect(plannedText({ plannedOn: "2027-03-01", plannedExact: false })).toBe("2027-03");
    expect(plannedText({ plannedOn: "2027-03-01", plannedExact: true })).toBe("2027-03-01");
    expect(plannedText({ plannedOn: null, plannedExact: false })).toBeNull();
  });

  it("offers this month and the next ones, and keeps a month outside that range that is already chosen", () => {
    const options = monthOptions("2026-12");
    expect(options[0]).toBe("2026-12");
    expect(options).toHaveLength(24);
    expect(options.at(-1)).toBe("2028-11");
    expect(monthOptions("2026-12", "2025-02")).toEqual(["2025-02", ...options]);
    expect(monthOptions("2026-12", "2027-01")).toEqual(options);
  });
});

describe("what has passed", () => {
  const today = "2026-12-10";

  it("is a day before today, or a month before this one", () => {
    const past = (value: string) => isPast(parsePlanned(value)!, today);
    expect(["2026-12-09", "2026-11", "2025-12"].map(past)).toEqual([true, true, true]);
    expect(["2026-12-10", "2026-12", "2027-01"].map(past)).toEqual([false, false, false]);
  });

  it("is left out of the days to choose, except what the idea already has", () => {
    const now = dayOptions("2026-12", today, null);
    expect([now.anyDay, now.days[0], now.days.length]).toEqual([true, today, 22]);
    expect(dayOptions("2026-12", today, "2026-12-03").days.slice(0, 2)).toEqual(["2026-12-03", today]);
    expect(dayOptions("2027-02", today, null).days).toHaveLength(28);
    expect(dayOptions("2025-03", today, "2025-03-14")).toEqual({ anyDay: false, days: ["2025-03-14"] });
    expect(dayOptions("2025-03", today, "2025-03")).toEqual({ anyDay: true, days: [] });
  });
});

describe("the plan of a period", () => {
  const idea = (id: string, plannedOn: string | null, plannedExact = false) => ({
    id,
    plannedOn,
    plannedExact,
  });

  it("puts each idea under its month: fixed days first and in order, then the ones with no day", () => {
    const plan = arrangePlan(
      [
        idea("any", "2027-02-01"),
        idea("late", "2027-02-20", true),
        idea("early", "2027-02-03", true),
        idea("jan", "2027-01-01"),
      ],
      "board",
      "2027-01",
    );
    expect(plan.months.map((m) => [m.month, m.ideas.map((i) => i.id)])).toEqual([
      ["2027-01", ["jan"]],
      ["2027-02", ["early", "late", "any"]],
      ["2027-03", []],
    ]);
    expect(plan.count).toBe(4);
  });

  it("keeps ideas with no month apart, and counts the ones planned outside the period", () => {
    const plan = arrangePlan(
      [idea("open", null), idea("in", "2027-05-01"), idea("out", "2028-05-01")],
      "year",
      "2027-01",
    );
    expect(plan.unplanned.map((i) => i.id)).toEqual(["open"]);
    expect(plan.elsewhere).toBe(1);
    expect(plan.count).toBe(1);
  });

  it("knows the nearest month with an idea before and after the period", () => {
    const ideas = [
      idea("long ago", "2026-02-01"),
      idea("before", "2026-11-14", true),
      idea("in", "2027-02-01"),
      idea("later", "2028-01-01"),
      idea("after", "2027-07-01"),
    ];
    expect(arrangePlan(ideas, "board", "2027-01")).toMatchObject({ before: "2026-11", after: "2027-07" });
    expect(arrangePlan(ideas, "board", "2028-01")).toMatchObject({ before: "2027-07", after: null });
    expect(arrangePlan([ideas[2]!], "board", "2027-01")).toMatchObject({ before: null, after: null });
  });
});
