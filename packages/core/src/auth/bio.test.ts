import { describe, expect, it } from "vitest";
import { BIO_MAX, cleanBio } from "./bio";

describe("what a member says about themselves", () => {
  it("is one paragraph without spaces around it", () => {
    expect(cleanBio("  Olive runs the shop.\n\nShe writes  about stock. ")).toEqual({
      ok: true,
      bio: "Olive runs the shop. She writes about stock.",
    });
    expect(cleanBio("")).toEqual({ ok: true, bio: "" });
    expect(cleanBio("Find me as @olive. মেহেদী 👩‍💻")).toMatchObject({ ok: true });
  });

  it("holds no email address", () => {
    expect(cleanBio("Write to olive@example.com.")).toEqual({ ok: false, reason: "address" });
  });

  it("is refused when it is too long, turns the text around or is not a text", () => {
    expect(cleanBio("x".repeat(BIO_MAX))).toMatchObject({ ok: true });
    for (const wrong of ["x".repeat(BIO_MAX + 1), "a\u202eb", "a\u0000b", 7, null, undefined])
      expect(cleanBio(wrong)).toEqual({ ok: false, reason: "text" });
  });
});
