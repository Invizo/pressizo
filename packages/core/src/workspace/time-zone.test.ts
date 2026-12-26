import { describe, expect, it } from "vitest";
import { timeZoneGroups } from "./time-zone";

describe("the list of time zones", () => {
  const groups = timeZoneGroups("Europe/Berlin", new Date("2027-01-10T00:00:00Z"));
  const find = (value: string) => groups.flatMap((g) => g.zones).find((z) => z.value === value);

  it("names a place and how far it is from UTC", () => {
    expect(find("Asia/Dhaka")?.label).toBe("Dhaka (UTC+6)");
    expect(find("America/Argentina/Buenos_Aires") ?? find("America/Buenos_Aires")).toBeDefined();
    expect(find("UTC")?.label).toBe("UTC");
    expect(groups.map((g) => g.region)).toContain("Europe");
  });

  it("holds the zone in use even when it goes by an older name", () => {
    const held = timeZoneGroups("Asia/Kolkata").concat(timeZoneGroups("Asia/Calcutta"));
    const values = held.flatMap((g) => g.zones.map((z) => z.value));
    expect(values).toEqual(expect.arrayContaining(["Asia/Kolkata", "Asia/Calcutta"]));
  });
});
