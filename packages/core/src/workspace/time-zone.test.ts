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

  it("shows the name a city has today, in its place in the alphabet, and keeps the value", () => {
    const labels = groups.flatMap((g) => g.zones.map((z) => z.label));
    expect(labels).toEqual(
      expect.arrayContaining(["Kolkata (UTC+5:30)", "Kyiv (UTC+2)", "Yangon (UTC+6:30)"]),
    );
    expect(labels.filter((l) => /^(Calcutta|Kiev|Rangoon|Saigon|Katmandu)/.test(l))).toEqual([]);
    const asia = groups.find((g) => g.region === "Asia")!.zones.map((z) => z.label);
    expect(asia).toEqual([...asia].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("never shows one city twice under one name", () => {
    for (const current of ["Asia/Kolkata", "Asia/Calcutta"]) {
      const asia = timeZoneGroups(current).find((g) => g.region === "Asia")!.zones;
      expect(new Set(asia.map((z) => z.label)).size).toBe(asia.length);
    }
  });

  it("holds the zone in use even when it goes by an older name", () => {
    const held = timeZoneGroups("Asia/Kolkata").concat(timeZoneGroups("Asia/Calcutta"));
    const values = held.flatMap((g) => g.zones.map((z) => z.value));
    expect(values).toEqual(expect.arrayContaining(["Asia/Kolkata", "Asia/Calcutta"]));
  });
});
