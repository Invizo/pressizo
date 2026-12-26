// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { SUPPORTED_BODIES, UNSUPPORTED_BODIES } from "./corpus";
import { checkBody, normalizeBody } from "./roundtrip";

describe("body round trip", () => {
  for (const [name, body] of Object.entries(SUPPORTED_BODIES)) {
    it(`keeps supported syntax: ${name}`, () => {
      expect(checkBody(body)).toEqual({ ok: true });
    });
  }
  for (const [name, body] of Object.entries(UNSUPPORTED_BODIES)) {
    it(`opens unsupported syntax in Markdown mode: ${name}`, () => {
      expect(checkBody(body).ok).toBe(false);
    });
  }
  it("ignores line endings and the final newline only", () => {
    expect(checkBody("## A\r\n\r\ntext\r\n\r\n")).toEqual({ ok: true });
    expect(normalizeBody("a\r\nb\n\n")).toBe("a\nb");
  });
  it("names the reason for an outside image", () => {
    expect(checkBody("![x](https://example.org/a.png)")).toEqual({ ok: false, reason: "remote_image" });
    expect(checkBody("![x](//example.org/a.png)")).toEqual({ ok: false, reason: "remote_image" });
  });
});
