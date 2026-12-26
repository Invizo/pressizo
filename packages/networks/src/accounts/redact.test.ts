import { describe, expect, it } from "vitest";
import { redactSecrets, REDACTED } from "./redact";

describe("redactSecrets", () => {
  it("removes known values wherever they appear", () => {
    const out = redactSecrets("token abc123XYZ was rejected, abc123XYZ again", ["abc123XYZ"]);
    expect(out).not.toContain("abc123XYZ");
    expect(out).toContain(REDACTED);
  });

  it("removes Authorization headers and token fields by shape", () => {
    const text =
      'Authorization: Bearer mock_x_at_AAAAAAAAAAAAAAAAAAAAAAAA {"access_token":"short-one","refresh_token":"another"} client_secret=hush&code=thecode';
    const out = redactSecrets(text);
    for (const leaked of ["mock_x_at_AAAA", "short-one", "another", "hush", "thecode"])
      expect(out).not.toContain(leaked);
  });

  it("removes long opaque strings", () => {
    expect(redactSecrets("failed for eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdef")).not.toContain(
      "eyJhbGci",
    );
  });

  it("leaves ordinary sentences alone", () => {
    const sentence = "LinkedIn answered 401: The token has expired";
    expect(redactSecrets(sentence)).toBe(sentence);
  });
});
