import { describe, expect, it } from "vitest";
import { windowOf } from "./numbers";

const NOW = new Date("2026-12-14T07:00:00.000Z");
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000);

describe("windowOf", () => {
  it("looks back for published and failed events", () => {
    expect(windowOf("published", at(-1), NOW, 7)).toBe("current");
    expect(windowOf("published", at(-7), NOW, 7)).toBe("current");
    expect(windowOf("published", at(-7.01), NOW, 7)).toBe("previous");
    expect(windowOf("failed", at(-14.01), NOW, 7)).toBeNull();
    expect(windowOf("published", at(1), NOW, 7)).toBeNull();
  });
  it("looks ahead for scheduled events and compares with the same length just ended", () => {
    expect(windowOf("scheduled", at(0), NOW, 30)).toBe("current");
    expect(windowOf("scheduled", at(29.9), NOW, 30)).toBe("current");
    expect(windowOf("scheduled", at(30), NOW, 30)).toBeNull();
    expect(windowOf("scheduled", at(-0.1), NOW, 30)).toBe("previous");
    expect(windowOf("scheduled", at(-31), NOW, 30)).toBeNull();
  });
});
