import { describe, expect, it } from "vitest";
import {
  barOf,
  dueWords,
  hoursOf,
  LINE_DAYS,
  lineFrom,
  linksIn,
  lookOf,
  minutesOf,
  repeatKey,
  repeatOf,
} from "./work-view";

/** A Friday. */
const TODAY = "2027-01-15";

it("says a day in words, and how late an open task is", () => {
  expect(dueWords(TODAY, TODAY, false)).toEqual({ day: "Today", late: 0 });
  expect(dueWords("2027-01-16", TODAY, false)).toEqual({ day: "Tomorrow", late: 0 });
  expect(dueWords("2027-01-12", TODAY, false)).toEqual({ day: "Tue 12 Jan", late: 3 });
  expect(dueWords("2027-01-12", TODAY, true)).toEqual({ day: "Tue 12 Jan", late: 0 });
  expect(dueWords("2026-12-31", TODAY, false)).toEqual({ day: "Thu 31 Dec 2026", late: 15 });
});

it("reads hours as people write them", () => {
  expect(["1.5", "1,5", "1:30", "90 min", "1.5 h", "2 hours"].map(minutesOf)).toEqual([
    90, 90, 90, 90, 90, 120,
  ]);
  expect(minutesOf(" ")).toBeNull();
  expect(["soon", "-1", "1:75", "1.2.3"].map(minutesOf)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect([90, 60, 20, null].map(hoursOf)).toEqual(["1.5", "1", "0.33", ""]);
});

it("gives a repeat back as it was", () => {
  const repeat = { every: 2, unit: "week" } as const;
  expect(repeatOf(repeatKey(repeat))).toEqual(repeat);
  expect(repeatOf(repeatKey(null))).toBeNull();
});

it("finds the addresses in a text without the marks around them", () => {
  expect(linksIn("See https://example.com/a, (https://example.com/b) and https://example.com/a.")).toEqual([
    "https://example.com/a",
    "https://example.com/b",
  ]);
  expect(linksIn("javascript:alert(1) and www.example.com")).toEqual([]);
});

it("takes the look of the address before the one chosen last", () => {
  expect(lookOf("board", "line")).toBe("board");
  expect(lookOf(undefined, "line")).toBe("line");
  expect(lookOf("nonsense", undefined)).toBe("list");
});

describe("the timeline", () => {
  const from = lineFrom(TODAY, 0);
  it("begins on the Monday of the week before", () => {
    expect(from).toBe("2027-01-04");
    expect(lineFrom("2027-01-17", 0)).toBe("2027-01-04");
    expect(lineFrom("2027-01-18", 0)).toBe("2027-01-11");
    expect(lineFrom(TODAY, 2)).toBe("2027-01-18");
  });
  it("cuts a bar at its edges and leaves out what lies outside", () => {
    expect(barOf({ startsOn: "2027-01-14", dueOn: "2027-01-15" }, from)).toEqual({ from: 10, to: 11 });
    expect(barOf({ startsOn: null, dueOn: "2027-01-15" }, from)).toEqual({ from: 11, to: 11 });
    expect(barOf({ startsOn: "2026-12-01", dueOn: "2027-06-01" }, from)).toEqual({
      from: 0,
      to: LINE_DAYS - 1,
    });
    expect(barOf({ startsOn: null, dueOn: "2027-01-03" }, from)).toBeNull();
    expect(barOf({ startsOn: "2027-02-15", dueOn: "2027-02-20" }, from)).toBeNull();
    expect(barOf({ startsOn: "2027-01-14", dueOn: null }, from)).toBeNull();
  });
});
