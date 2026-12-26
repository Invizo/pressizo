import { describe, expect, it } from "vitest";
import { NETWORK_NAMES } from "../media-limits";
import { daysOf, followerGrowth } from "./daily";

describe("daysOf", () => {
  it("counts days as the workspace zone does, both ends included", () => {
    // 23:30 UTC on the 12th is already the 13th in Berlin.
    expect(
      daysOf(new Date("2026-12-12T23:30:00Z"), new Date("2026-12-15T07:00:00Z"), "Europe/Berlin"),
    ).toEqual(["2026-12-13", "2026-12-14", "2026-12-15"]);
  });

  it("neither skips nor repeats a day when the clocks change", () => {
    const days = daysOf(new Date("2026-10-24T10:00:00Z"), new Date("2026-10-26T10:00:00Z"), "Europe/Berlin");
    expect(days).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
  });
});

describe("followerGrowth", () => {
  const days = ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
  const growth = (accounts: Parameters<typeof followerGrowth>[0]) =>
    followerGrowth(accounts, days, NETWORK_NAMES);

  it("starts at zero, may fall below it, and has no value before the first or after the last reading", () => {
    const points = [
      { day: "2026-12-11", followers: 100 },
      { day: "2026-12-12", followers: 97 },
    ];
    expect(growth([{ network: "x", points }])).toEqual([
      { key: "x", name: "X", values: [null, 0, -3, null] },
    ]);
  });

  it("adds up the accounts of one network and keeps the last count on a day without a reading", () => {
    const a = [
      { day: "2026-12-10", followers: 100 },
      { day: "2026-12-13", followers: 110 },
    ];
    const b = [
      { day: "2026-12-11", followers: 5000 },
      { day: "2026-12-12", followers: 5004 },
    ];
    expect(
      growth([
        { network: "x", points: a },
        { network: "x", points: b },
      ])[0]!.values,
    ).toEqual([0, 0, 4, 14]);
  });

  it("measures from the first reading in the period, not from one before it", () => {
    const points = [
      { day: "2026-12-09", followers: 50 },
      { day: "2026-12-10", followers: 80 },
      { day: "2026-12-11", followers: 81 },
    ];
    expect(growth([{ network: "x", points }])[0]!.values).toEqual([0, 1, null, null]);
  });
});
