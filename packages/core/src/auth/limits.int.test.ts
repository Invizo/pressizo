import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { handleRequestCode, handleVerifyCode } from "./http";
import { HOUR_MS, LOCKOUT_MS, MINUTE_MS } from "./policy";
import { requestCode, verifyCode } from "./signin";

const OWNER = "owner@example.com";

describe("protection against guessing", () => {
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
    const out = await verifyCode(fx!.deps, { email, code, ip });
    await out.settled;
    return out.result;
  };
  const wrongFor = (email: string) => (fx!.mailer.lastCode(email) === "000000" ? "000001" : "000000");

  describe("wrong entries per code", () => {
    it("5 wrong entries void the code, even for the correct code afterwards", async () => {
      await request(OWNER);
      const right = fx!.mailer.lastCode(OWNER);
      for (let i = 0; i < 4; i++) {
        expect(await verify(OWNER, wrongFor(OWNER))).toMatchObject({ ok: false, reason: "wrong" });
      }
      const fifth = await verify(OWNER, wrongFor(OWNER));
      expect(fifth).toMatchObject({ ok: false, reason: "wrong" });
      expect(fifth.ok === false && fifth.message).toMatch(/cancelled/);
      expect(await verify(OWNER, right)).toMatchObject({ ok: false, reason: "void" });
    });

    it("4 wrong entries leave the code working", async () => {
      await request(OWNER);
      for (let i = 0; i < 4; i++) await verify(OWNER, wrongFor(OWNER));
      expect((await verify(OWNER, fx!.mailer.lastCode(OWNER))).ok).toBe(true);
    });
  });

  describe("code requests per hour", () => {
    it("a sixth request for one address sends no email and says how many minutes to wait", async () => {
      for (let i = 0; i < 5; i++) {
        expect(await request(OWNER)).toEqual({ status: "sent" });
        fx!.clock.advance(MINUTE_MS);
      }
      const sixth = await request(OWNER);
      expect(sixth).toMatchObject({ status: "limited", minutesToWait: 55 });
      expect(sixth.status === "limited" && sixth.message).toBe(
        "Too many codes were requested. Try again in 55 minutes.",
      );
      expect(fx!.mailer.to(OWNER)).toHaveLength(5);
    });

    it("a refused request leaves the newest earlier code working", async () => {
      for (let i = 0; i < 5; i++) await request(OWNER);
      const newest = fx!.mailer.lastCode(OWNER);
      await request(OWNER);
      expect((await verify(OWNER, newest)).ok).toBe(true);
    });

    it("an hour after the first request, requests work again", async () => {
      for (let i = 0; i < 5; i++) await request(OWNER);
      expect((await request(OWNER)).status).toBe("limited");
      fx!.clock.advance(HOUR_MS + 1000);
      expect(await request(OWNER)).toEqual({ status: "sent" });
    });

    it("says 1 minute, singular, when one minute is left", async () => {
      for (let i = 0; i < 5; i++) await request(OWNER);
      fx!.clock.advance(HOUR_MS - 30_000);
      const result = await request(OWNER);
      expect(result.status === "limited" && result.message).toBe(
        "Too many codes were requested. Try again in 1 minute.",
      );
    });

    it("an unknown address is limited the same way, so the limit reveals nothing", async () => {
      for (let i = 0; i < 5; i++) await request("nobody@example.com");
      expect((await request("nobody@example.com")).status).toBe("limited");
    });

    it("a 21st request from one IP address within an hour is refused, across addresses", async () => {
      for (let i = 0; i < 20; i++) {
        expect((await request(`person${i}@example.com`, "198.51.100.9")).status).toBe("sent");
      }
      const result = await request("person99@example.com", "198.51.100.9");
      expect(result).toMatchObject({ status: "limited" });
      expect((await request("person99@example.com", "198.51.100.10")).status).toBe("sent");
    });
  });

  describe("lockout after 10 failures", () => {
    async function tenFailures() {
      for (let round = 0; round < 2; round++) {
        await request(OWNER);
        for (let i = 0; i < 5; i++) await verify(OWNER, wrongFor(OWNER));
      }
    }

    it("locks the address for 15 minutes and emails the member", async () => {
      await tenFailures();
      const [notice] = fx!.mailer.to(OWNER).filter((m) => /tried to sign in/.test(m.subject));
      expect(notice).toBeDefined();
      expect(notice!.text).toMatch(/15 minutes/);
      expect(notice!.text).not.toMatch(/\b\d{6}\b/);

      const request1 = await request(OWNER);
      expect(request1).toMatchObject({ status: "locked", minutesToWait: 15 });
      const entry = await verify(OWNER, "123456");
      expect(entry).toMatchObject({ ok: false, reason: "locked", minutesToWait: 15 });
      expect(entry.ok === false && entry.message).toBe(
        "Too many wrong tries. Sign-in is paused. Try again in 15 minutes.",
      );
    });

    it("counts down the minutes to wait", async () => {
      await tenFailures();
      fx!.clock.advance(5 * MINUTE_MS);
      expect(await request(OWNER)).toMatchObject({ status: "locked", minutesToWait: 10 });
    });

    it("refuses even the correct code while locked, and works again after 15 minutes", async () => {
      await request(OWNER);
      const goodCode = fx!.mailer.lastCode(OWNER);
      for (let i = 0; i < 5; i++) await verify(OWNER, wrongFor(OWNER));
      await request(OWNER);
      const secondCode = fx!.mailer.lastCode(OWNER);
      for (let i = 0; i < 5; i++) await verify(OWNER, secondCode === "000000" ? "000001" : "000000");
      expect(goodCode).toBeDefined();
      expect(await verify(OWNER, secondCode)).toMatchObject({ ok: false, reason: "locked" });
      fx!.clock.advance(LOCKOUT_MS + 1000);
      expect(await request(OWNER)).toEqual({ status: "sent" });
      expect((await verify(OWNER, fx!.mailer.lastCode(OWNER))).ok).toBe(true);
    });

    it("starts counting again after a lockout: one failure does not lock a second time", async () => {
      await tenFailures();
      fx!.clock.advance(LOCKOUT_MS + 1000);
      await request(OWNER);
      await verify(OWNER, wrongFor(OWNER));
      expect(await request(OWNER)).toEqual({ status: "sent" });
    });

    it("an unknown address is locked the same way and no notice is mailed", async () => {
      const email = "nobody@example.com";
      for (let round = 0; round < 2; round++) {
        await request(email);
        for (let i = 0; i < 5; i++) await verify(email, "123456");
      }
      expect(await request(email)).toMatchObject({ status: "locked", minutesToWait: 15 });
      expect(fx!.mailer.to(email)).toHaveLength(0);
    });

    it("failures older than an hour do not add up", async () => {
      await request(OWNER);
      for (let i = 0; i < 5; i++) await verify(OWNER, wrongFor(OWNER));
      fx!.clock.advance(HOUR_MS + MINUTE_MS);
      await request(OWNER);
      for (let i = 0; i < 5; i++) await verify(OWNER, wrongFor(OWNER));
      expect(await request(OWNER)).toEqual({ status: "sent" });
    });
  });

  describe("over HTTP", () => {
    it("answers 429 with the minutes message and a Retry-After header", async () => {
      const post = () =>
        handleRequestCode(
          fx!.deps,
          new Request(`${fx!.deps.appUrl}/api/auth/request-code`, {
            method: "POST",
            headers: { origin: fx!.deps.appUrl, "x-forwarded-for": "198.51.100.1" },
            body: JSON.stringify({ email: OWNER }),
          }),
        );
      for (let i = 0; i < 5; i++) expect((await post()).status).toBe(200);
      const res = await post();
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("3600");
      expect(((await res.json()) as { message: string }).message).toMatch(/Try again in 60 minutes/);
    });

    it("answers 429 to an entry during lockout", async () => {
      for (let round = 0; round < 2; round++) {
        await request(OWNER);
        for (let i = 0; i < 5; i++) await verify(OWNER, wrongFor(OWNER));
      }
      const res = await handleVerifyCode(
        fx!.deps,
        new Request(`${fx!.deps.appUrl}/api/auth/verify-code`, {
          method: "POST",
          headers: { origin: fx!.deps.appUrl },
          body: JSON.stringify({ email: OWNER, code: "123456" }),
        }),
      );
      expect(res.status).toBe(429);
    });
  });
});
