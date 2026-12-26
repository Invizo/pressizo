import { describe, expect, it } from "vitest";
import {
  isCheckState,
  pkce,
  readCheckState,
  signCheckState,
  signInstallState,
  verifyInstallState,
} from "./install-state";

const SECRET = "test-only-auth-secret-not-for-real-use-000";
const MEMBER = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-23T10:00:00Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

describe("the state of the GitHub sign-in after an install", () => {
  const state = signCheckState(SECRET, MEMBER, "1001", NOW);

  it("gives the installation number back to the member who started, for 15 minutes", () => {
    expect(readCheckState(SECRET, MEMBER, state, later(14))).toEqual({ installationId: "1001" });
    expect(readCheckState(SECRET, MEMBER, state, later(16))).toBeNull();
    const any = signCheckState(SECRET, MEMBER, null, NOW);
    expect(readCheckState(SECRET, MEMBER, any, NOW)).toEqual({ installationId: null });
  });

  it("is refused when any part of it was changed or left out", () => {
    const parts = state.split(".");
    for (let i = 0; i < parts.length; i++) {
      const changed = parts.map((p, n) => (n === i ? `${p}9` : p)).join(".");
      expect(readCheckState(SECRET, MEMBER, changed, NOW), `part ${i}`).toBeNull();
      expect(readCheckState(SECRET, MEMBER, parts.filter((_, n) => n !== i).join("."), NOW)).toBeNull();
    }
    for (const nothing of [null, undefined, "", "check", "....."])
      expect(readCheckState(SECRET, MEMBER, nothing, NOW)).toBeNull();
  });

  it("is refused for another member and under another secret", () => {
    expect(readCheckState(SECRET, MEMBER.replace(/1$/, "2"), state, NOW)).toBeNull();
    expect(readCheckState(`${SECRET}x`, MEMBER, state, NOW)).toBeNull();
  });

  it("cannot be swapped with the state of the install itself", () => {
    const install = signInstallState(SECRET, MEMBER, NOW);
    expect(isCheckState(state)).toBe(true);
    expect(isCheckState(install)).toBe(false);
    expect(verifyInstallState(SECRET, MEMBER, state, NOW)).toBe(false);
    expect(readCheckState(SECRET, MEMBER, install, NOW)).toBeNull();
  });

  it("is different every time, and so is its PKCE verifier", () => {
    const other = signCheckState(SECRET, MEMBER, "1001", NOW);
    expect(other).not.toBe(state);
    expect(pkce(SECRET, other).verifier).not.toBe(pkce(SECRET, state).verifier);
    expect(pkce(SECRET, state)).toEqual(pkce(SECRET, state));
    // RFC 7636: 43 to 128 characters.
    expect(pkce(SECRET, state).verifier).toMatch(/^[\w-]{43,128}$/);
  });
});
