import { describe, expect, it } from "vitest";
import { markerColour } from "./apps";

describe("app marker colour", () => {
  it("uses the token for each known app", () => {
    expect(markerColour("gridora")).toBe("var(--app-gridora)");
    expect(markerColour("odoosync")).toBe("var(--app-odoosync)");
  });

  it("uses the neutral marker for an app with no colour yet", () => {
    expect(markerColour("something-new")).toBe("var(--app-none)");
    expect(markerColour(null)).toBe("var(--app-none)");
  });
});
