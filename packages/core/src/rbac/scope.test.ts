import { describe, expect, it } from "vitest";
import { effectiveScope } from "./scope";

describe("effectiveScope", () => {
  it("is every app when nothing limits it", () => {
    expect(effectiveScope(null, null)).toBeNull();
    expect(effectiveScope()).toBeNull();
  });
  it("is the one limit when only one side limits", () => {
    expect(effectiveScope(null, ["gridora"])).toEqual(["gridora"]);
    expect(effectiveScope(["gridora"], null)).toEqual(["gridora"]);
  });
  it("is the apps both allow", () => {
    expect(effectiveScope(["gridora", "fraudguard"], ["gridora", "other"])).toEqual(["gridora"]);
    expect(effectiveScope(["gridora"], ["fraudguard"])).toEqual([]);
  });
  it("does not change the lists it is given", () => {
    const a = ["gridora"];
    effectiveScope(a, ["gridora"]);
    expect(a).toEqual(["gridora"]);
  });
});
