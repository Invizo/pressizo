import { describe, expect, it } from "vitest";
import { axisLabel, axisTicks, dayLabel, dayRange, labelledDays, runsOf } from "./chart";

describe("axisTicks", () => {
  it.each([
    [[], [0, 1, 2]],
    [
      [0, 0],
      [0, 1, 2],
    ],
    [[1], [0, 1, 2]],
    [[7], [0, 2, 4, 6, 8]],
    [[412], [0, 200, 400, 600]],
    [
      [-3, 0],
      [-3, -2, -1, 0],
    ],
    [
      [-3, 9],
      [-5, 0, 5, 10],
    ],
  ])("%j gives %j", (values, ticks) => expect(axisTicks(values)).toEqual(ticks));

  it("holds every value, whatever its size", () => {
    for (let max = 1; max < 50_000; max = max * 2 + 1) {
      const ticks = axisTicks([max]);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeLessThanOrEqual(6);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
  });
});

describe("labels", () => {
  it("writes days and periods, with both years only where they differ", () => {
    expect(dayLabel("2026-09-05")).toBe("5 Sep");
    expect(dayRange("2026-11-25", "2026-12-25")).toBe("25 Nov to 25 Dec 2026");
    expect(dayRange("2026-12-08", "2027-01-07")).toBe("8 Dec 2026 to 7 Jan 2027");
  });

  it("shortens values only on an axis that reaches ten thousand", () => {
    expect(axisLabel(5000, 8000)).toBe("5,000");
    expect(axisLabel(5000, 20_000)).toBe("5K");
    expect(axisLabel(2_000_000, 4_000_000)).toBe("2M");
  });

  it.each([8, 31, 91])("labels the last of %i days, and a phone shows some of the same days", (count) => {
    const labels = labelledDays(count);
    expect(labels.at(-1)).toEqual({ index: count - 1, sparse: true });
    expect(labels.length).toBeLessThanOrEqual(13);
    expect(labels.filter((l) => l.sparse).length).toBe(4);
  });
});

describe("runsOf", () => {
  it("splits at days without a value and keeps zero as a value", () => {
    expect(runsOf([null, 0, 4, null, 2])).toEqual([
      [
        { index: 1, value: 0 },
        { index: 2, value: 4 },
      ],
      [{ index: 4, value: 2 }],
    ]);
  });
});
