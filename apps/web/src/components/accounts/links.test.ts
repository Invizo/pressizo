import { describe, expect, it } from "vitest";
import { COMPANY, columnsFor, differences, flip, isEmpty, ownApp } from "./links";

const APPS = [
  { slug: "gridora", name: "Gridora" },
  { slug: "invizoai", name: "Invizo AI" },
  { slug: "old", name: "Old app", off: true },
];

describe("the app an account is named after", () => {
  it.each([
    ["Gridora", ["gridora"]],
    ["gridora.app", ["gridora"]],
    ["InvizoAI Official", ["invizoai"]],
    ["Studio Mock", []],
    ["My Gridora", []],
    ["Old app", []],
  ])("%s", (name, apps) => {
    expect(ownApp(name, APPS)).toEqual(apps);
  });

  it("never matches an app whose name has no letters or digits", () => {
    expect(ownApp("Anything", [{ slug: "e", name: "!!!" }])).toEqual([]);
  });
});

describe("ticks", () => {
  const start = { apps: ["gridora"], company: false };

  it("flipping the changed ones again gives back what was there", () => {
    const now = flip(start, ["invizoai", COMPANY, "gridora"]);
    expect(now).toEqual({ apps: ["invizoai"], company: true });
    expect(flip(now, differences(start, now))).toEqual(start);
  });

  it("the order of the apps is no difference", () => {
    expect(differences({ apps: ["a", "b"], company: true }, { apps: ["b", "a"], company: true })).toEqual([]);
  });

  it("the company alone is enough", () => {
    expect(isEmpty({ apps: [], company: true })).toBe(false);
    expect(isEmpty({ apps: [], company: false })).toBe(true);
  });

  it("only a member with every app has the company column", () => {
    expect(columnsFor(APPS, true).map((c) => c.name)).toEqual([
      "Gridora",
      "Invizo AI",
      "Old app",
      "Whole company",
    ]);
    expect(columnsFor(APPS, false).map((c) => c.key)).not.toContain(COMPANY);
  });
});
