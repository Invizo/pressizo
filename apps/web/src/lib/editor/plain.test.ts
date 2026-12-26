import { describe, expect, it } from "vitest";
import { plainText } from "./plain";

describe("plainText", () => {
  it("keeps ordinary text and line breaks", () => {
    expect(plainText("One line\nSecond line\n\nThird")).toBe("One line\nSecond line\n\nThird");
  });
  it("turns other line endings into line breaks", () => {
    expect(plainText("a\r\nb\rc\u2028d\u2029e")).toBe("a\nb\nc\nd\ne");
  });
  it("replaces non-breaking spaces and removes invisible characters and controls", () => {
    expect(plainText("a\u00a0b\u202fc\u200bd\ufeffe\u0007f")).toBe("a b cdef");
  });
  it("keeps emoji and non-Latin text", () => {
    expect(plainText("Café 東京 😀")).toBe("Café 東京 😀");
  });
});
