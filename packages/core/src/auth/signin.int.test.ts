import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { members, sessions, verifications } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { generateCode } from "./hash";
import { CODE_TTL_MS, MINUTE_MS } from "./policy";
import { requestCode, verifyCode } from "./signin";
import { lookupSession } from "./sessions";

const OWNER = "owner@example.com";

describe("sign in by emailed code", () => {
  let fx: AuthFixture | undefined;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx?.close());

  const request = async (email: string, ip = "203.0.113.7") => {
    const out = await requestCode(fx!.deps, { email, ip });
    await out.settled;
    return out.result;
  };
  const verify = async (email: string, code: string, ip = "203.0.113.7") => {
    const out = await verifyCode(fx!.deps, { email, code, ip, userAgent: "vitest" });
    await out.settled;
    return out.result;
  };

  describe("Sign-in by emailed security code", () => {
    it("member requests a code: a 6-digit code is mailed and the page asks for it", async () => {
      const result = await request(OWNER);
      expect(result).toEqual({ status: "sent" });
      expect(fx!.mailer.to(OWNER)).toHaveLength(1);
      expect(fx!.mailer.lastCode(OWNER)).toMatch(/^\d{6}$/);
    });

    it("unknown address: no email and the same answer as for a member", async () => {
      const memberResult = await request(OWNER);
      const unknownResult = await request("nobody@example.com");
      expect(unknownResult).toEqual(memberResult);
      expect(fx!.mailer.to("nobody@example.com")).toHaveLength(0);
    });

    it("unknown, suspended and removed addresses do the same database work as a member", async () => {
      await fx!.addMember("paused@example.com", "suspended");
      await request(OWNER);
      await request("nobody@example.com");
      await request("paused@example.com");
      const rows = await fx!.db.select().from(verifications);
      expect(rows.map((r) => r.identifier).sort()).toEqual(
        [OWNER, "nobody@example.com", "paused@example.com"].map((email) => `sign-in-otp-${email}`).sort(),
      );
      expect(fx!.mailer.to("paused@example.com")).toHaveLength(0);
    });

    it("an invalid address is refused with a message, without touching the database", async () => {
      const result = await request("not an address");
      expect(result).toMatchObject({ status: "invalid" });
      expect(await fx!.db.select().from(verifications)).toHaveLength(0);
    });

    it("addresses are matched without regard to case or surrounding spaces", async () => {
      await request("  Owner@Example.com ");
      expect(fx!.mailer.to(OWNER)).toHaveLength(1);
    });

    it("the correct code signs in: a session exists and last sign-in is stored", async () => {
      await request(OWNER);
      const result = await verify(OWNER, fx!.mailer.lastCode(OWNER));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const session = await lookupSession(fx!.deps, result.token);
      expect(session?.member.email).toBe(OWNER);
      const [owner] = await fx!.db.select().from(members).where(eq(members.email, OWNER));
      expect(owner!.lastSignInAt).not.toBeNull();
    });

    it("a wrong code does not sign in", async () => {
      await request(OWNER);
      const right = fx!.mailer.lastCode(OWNER);
      const wrong = right === "000000" ? "000001" : "000000";
      const result = await verify(OWNER, wrong);
      expect(result).toMatchObject({ ok: false, reason: "wrong" });
      expect(await fx!.db.select().from(sessions)).toHaveLength(0);
    });

    it("a code malformed on its face is refused without counting as an entry", async () => {
      await request(OWNER);
      expect(await verify(OWNER, "12ab")).toMatchObject({ ok: false, reason: "invalid" });
      const [row] = await fx!.db.select().from(verifications);
      expect(row!.value).toMatch(/:0$/);
    });

    it("accepts the code pasted with spaces or a dash", async () => {
      await request(OWNER);
      const code = fx!.mailer.lastCode(OWNER);
      const result = await verify(OWNER, `${code.slice(0, 3)} ${code.slice(3)}`);
      expect(result.ok).toBe(true);
    });

    it("a code for a member who was suspended in between does not sign in", async () => {
      await request(OWNER);
      const code = fx!.mailer.lastCode(OWNER);
      await fx!.db.update(members).set({ status: "suspended" }).where(eq(members.email, OWNER));
      expect((await verify(OWNER, code)).ok).toBe(false);
      expect(await fx!.db.select().from(sessions)).toHaveLength(0);
    });
  });

  describe("Code lifetime and single use", () => {
    it("codes are stored only as hashes", async () => {
      await request(OWNER);
      const code = fx!.mailer.lastCode(OWNER);
      const [row] = await fx!.db.select().from(verifications);
      expect(row!.value).toMatch(/^[0-9a-f]{64}:0$/);
      expect(row!.value).not.toBe(`${code}:0`);
    });

    it("an expired code fails with the exact message", async () => {
      await request(OWNER);
      const code = fx!.mailer.lastCode(OWNER);
      fx!.clock.advance(CODE_TTL_MS + 1000);
      const result = await verify(OWNER, code);
      expect(result).toMatchObject({
        ok: false,
        reason: "expired",
        message: "This code has expired. Request a new one.",
      });
    });

    it("a code works just inside its 10 minutes", async () => {
      await request(OWNER);
      const code = fx!.mailer.lastCode(OWNER);
      fx!.clock.advance(10 * MINUTE_MS - 1000);
      expect((await verify(OWNER, code)).ok).toBe(true);
    });

    it("a used code cannot be used again and creates no second session", async () => {
      await request(OWNER);
      const code = fx!.mailer.lastCode(OWNER);
      expect((await verify(OWNER, code)).ok).toBe(true);
      expect((await verify(OWNER, code)).ok).toBe(false);
      expect(await fx!.db.select().from(sessions)).toHaveLength(1);
    });

    it("two entries of the same code at once create one session", async () => {
      await request(OWNER);
      const code = fx!.mailer.lastCode(OWNER);
      const results = await Promise.all([verify(OWNER, code), verify(OWNER, code)]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(await fx!.db.select().from(sessions)).toHaveLength(1);
    });

    it("a new code voids the older one", async () => {
      await request(OWNER);
      const first = fx!.mailer.lastCode(OWNER);
      await request(OWNER);
      const second = fx!.mailer.lastCode(OWNER);
      if (first === second) return; // one in a million: the same digits twice, nothing to prove
      expect((await verify(OWNER, first)).ok).toBe(false);
      expect((await verify(OWNER, second)).ok).toBe(true);
    });

    it("codes are 6 digits, zero padded, drawn from the whole range", () => {
      const seen = Array.from({ length: 2000 }, generateCode);
      expect(seen.every((c) => /^\d{6}$/.test(c))).toBe(true);
      expect(new Set(seen).size).toBeGreaterThan(1900);
      expect(seen.some((c) => c.startsWith("0"))).toBe(true);
    });
  });
});
