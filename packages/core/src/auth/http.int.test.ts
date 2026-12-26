import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { handleRequestCode, handleVerifyCode } from "./http";
import { lookupSession } from "./sessions";

describe("sign-in routes", () => {
  let fx: AuthFixture | undefined;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx?.close());

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`${fx!.deps.appUrl}${path}`, {
      method: "POST",
      headers: { origin: fx!.deps.appUrl, "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("the answer to a code request is byte for byte the same for a member and a stranger", async () => {
    const member = await handleRequestCode(
      fx!.deps,
      post("/api/auth/request-code", { email: "owner@example.com" }),
    );
    const stranger = await handleRequestCode(
      fx!.deps,
      post("/api/auth/request-code", { email: "nobody@example.com" }),
    );
    expect(member.status).toBe(stranger.status);
    expect(await member.text()).toBe(await stranger.text());
  });

  it("verifying sets an HttpOnly session cookie that resolves to the member", async () => {
    await handleRequestCode(fx!.deps, post("/api/auth/request-code", { email: "owner@example.com" }));
    const res = await handleVerifyCode(
      fx!.deps,
      post("/api/auth/verify-code", {
        email: "owner@example.com",
        code: fx!.mailer.lastCode("owner@example.com"),
      }),
    );
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const token = cookie.match(/studio_session=([^;]+)/)![1];
    expect((await lookupSession(fx!.deps, token))?.member.email).toBe("owner@example.com");
  });

  it("a wrong code answers 401 with a message and sets no cookie", async () => {
    await handleRequestCode(fx!.deps, post("/api/auth/request-code", { email: "owner@example.com" }));
    const res = await handleVerifyCode(
      fx!.deps,
      post("/api/auth/verify-code", {
        email: "owner@example.com",
        code: "000000" === fx!.mailer.lastCode("owner@example.com") ? "000001" : "000000",
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(((await res.json()) as { message: string }).message).toMatch(/not right/);
  });

  it("refuses cross-origin posts to both routes with 403", async () => {
    const evil = { origin: "https://evil.example.net" };
    expect(
      (
        await handleRequestCode(
          fx!.deps,
          post("/api/auth/request-code", { email: "owner@example.com" }, evil),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await handleVerifyCode(
          fx!.deps,
          post("/api/auth/verify-code", { email: "owner@example.com", code: "123456" }, evil),
        )
      ).status,
    ).toBe(403);
    expect(fx!.mailer.sent).toHaveLength(0);
  });

  it("answers 400 to a body that is not JSON", async () => {
    expect((await handleRequestCode(fx!.deps, post("/api/auth/request-code", "not json"))).status).toBe(400);
  });
});
