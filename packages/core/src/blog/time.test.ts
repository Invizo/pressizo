import { describe, expect, it } from "vitest";
import { formatInZone, fromLocalInput, todayIn, toLocalInput } from "./time";

describe("workspace time zone", () => {
  it("reads 21 December 09:00 Europe/Berlin as 08:00 UTC", () => {
    expect(fromLocalInput("2027-12-21T09:00", "Europe/Berlin")?.toISOString()).toBe(
      "2027-12-21T08:00:00.000Z",
    );
  });
  it("uses summer time in summer", () => {
    expect(fromLocalInput("2027-07-01T09:00", "Europe/Berlin")?.toISOString()).toBe(
      "2027-07-01T07:00:00.000Z",
    );
  });
  it("refuses a time that does not exist and text that is not a time", () => {
    expect(fromLocalInput("2027-03-28T02:30", "Europe/Berlin")).toBeNull();
    expect(fromLocalInput("2027-02-30T09:00", "Europe/Berlin")).toBeNull();
    expect(fromLocalInput("tomorrow", "Europe/Berlin")).toBeNull();
  });
  it("counts the day where the team is", () => {
    const late = new Date("2027-01-10T23:30:00Z");
    expect(todayIn("Europe/Berlin", late)).toBe("2027-01-11");
    expect(todayIn("UTC", late)).toBe("2027-01-10");
    expect(formatInZone(late, "Europe/Berlin")).toBe("11 Jan 2027, 00:30");
    expect(toLocalInput(late, "Europe/Berlin")).toBe("2027-01-11T00:30");
  });
});
