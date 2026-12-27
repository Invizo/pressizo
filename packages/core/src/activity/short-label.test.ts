import { describe, expect, it } from "vitest";
import { shortLabel } from "./short-label";

describe("the name of an idea or a social post in the activity log", () => {
  it("keeps a short text, on one line", () => {
    expect(shortLabel("Spring\n\nstocktake  tips ")).toBe("Spring stocktake tips");
    expect(shortLabel("x".repeat(60))).toBe("x".repeat(60));
  });

  it("ends a long text after a whole word, and shows that it goes on", () => {
    const label = shortLabel("How to count the stock of a small shop without closing it for a whole day");
    expect(label).toBe("How to count the stock of a small shop without closing it...");
    expect(label.length).toBeLessThanOrEqual(60);
  });

  it("cuts one long word or address where it must, never through a character", () => {
    expect(shortLabel("a".repeat(80))).toBe(`${"a".repeat(57)}...`);
    expect(shortLabel("😀".repeat(40))).toBe(`${"😀".repeat(28)}...`);
  });
});
