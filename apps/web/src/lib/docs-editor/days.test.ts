import { describe, expect, it } from "vitest";
import { daysFor } from "./days";

// A Tuesday.
const TODAY = "2026-12-29";

describe("a day behind @", () => {
  it.each([
    ["", ["2026-12-29", "2026-12-30"]],
    ["tod", ["2026-12-29"]],
    ["tom", ["2026-12-30"]],
    ["yest", ["2026-12-28"]],
    ["friday", ["2027-01-01"]],
    ["tue", ["2027-01-05"]],
    ["2027-02-03", ["2027-02-03"]],
    ["3 jan", ["2027-01-03"]],
    ["jan 3", ["2027-01-03"]],
    ["28 dec", ["2026-12-28"]],
    ["28 dec 2028", ["2028-12-28"]],
  ])("%s", (typed, days) => expect(daysFor(typed, TODAY)).toEqual(days));

  it.each(["31 feb", "2027-02-30", "grace", "12"])("knows no day for %s", (typed) =>
    expect(daysFor(typed, TODAY)).toEqual([]),
  );
});
