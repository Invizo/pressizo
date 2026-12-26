import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { handleVerifyCode } from "../auth/http";
import { guardRequest } from "../rbac/guard";
import { consume, LIMITS } from "./limiter";

describe("route rate limits", () => {
  let fx: AuthFixture | undefined;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx?.close());

  it("allows up to the limit in a window, then refuses with a wait time", async () => {
    const rule = { bucket: "t", limit: 3, windowMs: 60_000 };
    for (let i = 0; i < 3; i++) expect((await consume(fx!.db, rule, "a", fx!.clock.now)).allowed).toBe(true);
    const fourth = await consume(fx!.db, rule, "a", fx!.clock.now);
    if (fourth.allowed) throw new Error("expected a refusal");
    expect(fourth.retryAfterSeconds).toBeGreaterThan(0);
    expect(fourth.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("counts each key on its own and starts again in the next window", async () => {
    const rule = { bucket: "t", limit: 1, windowMs: 60_000 };
    await consume(fx!.db, rule, "a", fx!.clock.now);
    expect((await consume(fx!.db, rule, "b", fx!.clock.now)).allowed).toBe(true);
    expect((await consume(fx!.db, rule, "a", fx!.clock.now)).allowed).toBe(false);
    fx!.clock.advance(61_000);
    expect((await consume(fx!.db, rule, "a", fx!.clock.now)).allowed).toBe(true);
  });

  it("counts correctly when requests arrive at once", async () => {
    const rule = { bucket: "t", limit: 5, windowMs: 60_000 };
    const results = await Promise.all(
      Array.from({ length: 12 }, () => consume(fx!.db, rule, "a", fx!.clock.now)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  it("verify-code answers 429 with Retry-After once one address has tried too often", async () => {
    const send = () =>
      handleVerifyCode(
        fx!.deps,
        new Request("https://studio.example.com/api/auth/verify-code", {
          method: "POST",
          headers: {
            origin: "https://studio.example.com",
            "content-type": "application/json",
            "x-forwarded-for": "198.51.100.9",
          },
          body: JSON.stringify({ email: "nobody@example.com", code: "000000" }),
        }),
      );
    let last: Response | undefined;
    for (let i = 0; i <= LIMITS.verifyCodeIp.limit; i++) last = await send();
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await last!.json()) as { error: string };
    expect(body.error).toBe("rate_limited");
  });

  it("limits state-changing requests of one member", async () => {
    const { createSession } = await import("../auth/sessions");
    const made = await createSession(fx!.deps, { memberId: fx!.ownerId, ip: null, userAgent: null });
    const { csrfTokenFor } = await import("../auth/csrf");
    const request = () =>
      new Request("https://studio.example.com/api/x", {
        method: "POST",
        headers: {
          origin: "https://studio.example.com",
          cookie: `studio_session=${made.token}`,
          "x-csrf-token": csrfTokenFor(made.session.csrfSecret),
        },
      });
    let refused: Response | undefined;
    for (let i = 0; i <= LIMITS.memberChanges.limit && !refused; i++) {
      const out = await guardRequest(fx!.deps, request(), "blog.view");
      if (!out.ok && out.response.status === 429) refused = out.response;
    }
    expect(refused?.status).toBe(429);
  });
});
