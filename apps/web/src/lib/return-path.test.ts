import { describe, expect, it } from "vitest";
import { safeReturnPath, signInAddress } from "./return-path";

describe("where sign-in leads back to", () => {
  it("keeps a page of the Studio with its query", () => {
    const path = "/oauth/authorize?client_id=https%3A%2F%2Ftool.example%2Fc.json&state=a%2Bb";
    expect(safeReturnPath(path)).toBe(path);
    expect(safeReturnPath("/calendar#today")).toBe("/calendar#today");
  });

  it.each([
    ["another site without a scheme", "//other.example"],
    ["another site", "https://other.example/oauth/authorize"],
    ["a backslash form", "/\\other.example"],
    ["two backslashes", "\\\\other.example"],
    ["a hidden tab", "/\t/other.example"],
    ["a line break", "/\n/other.example"],
    ["a path that turns into another site", "/.//other.example"],
    ["the same with two dots", "/a/..//other.example"],
    ["a script", "javascript:alert(1)"],
    ["a word", "calendar"],
    ["nothing", undefined],
    ["a list", ["/calendar", "/posts"]],
    ["an endless one", `/${"a".repeat(9_000)}`],
    ["the sign-in page itself", "/sign-in?next=/sign-in"],
    ["an address for programs", "/api/github/install"],
  ])("ignores %s and leads Home", (_what, value) => expect(safeReturnPath(value)).toBe("/"));

  it("makes the sign-in address, and leaves the way back out when it is Home", () => {
    expect(signInAddress("/oauth/authorize?state=a&scope=read")).toBe(
      "/sign-in?next=%2Foauth%2Fauthorize%3Fstate%3Da%26scope%3Dread",
    );
    expect(signInAddress("//other.example")).toBe("/sign-in");
  });
});
