import { join } from "node:path";
import { EVERYTHING } from "@studio/api/catalogue";
import { DONE_BY, FOR_PROGRAMS, PERSON_ONLY, SAME_AS } from "@studio/api/testing/places";
import { describe, expect, it } from "vitest";
import { routesOf, scanWebApp } from "./route-manifest";

const routes = routesOf(scanWebApp(join(import.meta.dirname, "..")).entries);
const changes = routes.filter(
  (route) =>
    !/^(GET|HEAD|OPTIONS) /.test(route) &&
    !FOR_PROGRAMS.some((start) => route.split(" ")[1]!.startsWith(start)),
);

describe("everything a member can do in the Studio", () => {
  it("the assistant can do too, or a reason says why the person does it", () => {
    const done = new Set([...Object.values(SAME_AS), ...Object.keys(DONE_BY), ...Object.keys(PERSON_ONLY)]);
    expect(
      changes.filter((route) => !done.has(route)),
      "give each of these an operation (packages/api/src/operations) and a row in packages/api/src/testing/places.ts",
    ).toEqual([]);
  });

  it("is listed once and as it is now", () => {
    const names = new Set(EVERYTHING.map((o) => o.name));
    expect(Object.keys(SAME_AS).sort()).toEqual([...names].sort());
    expect(Object.values(DONE_BY).filter((name) => !names.has(name))).toEqual([]);
    const listed = [...Object.keys(DONE_BY), ...Object.keys(PERSON_ONLY)];
    expect(listed.filter((route) => !routes.includes(route))).toEqual([]);
    const twice = Object.keys(PERSON_ONLY).filter(
      (route) => route in DONE_BY || Object.values(SAME_AS).includes(route),
    );
    expect(twice).toEqual([]);
    for (const [route, reason] of Object.entries(PERSON_ONLY)) expect(reason, route).toMatch(/\.$/);
  });
});
