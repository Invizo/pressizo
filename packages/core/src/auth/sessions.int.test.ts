import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { members, sessions } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { handleSignOut } from "./http";
import { buildSessionCookie, SESSION_COOKIE } from "./cookie";
import { csrfTokenFor } from "./csrf";
import { ABSOLUTE_SESSION_MS, IDLE_SESSION_MS } from "./policy";
import { createSession, lookupSession, revokeAllSessions } from "./sessions";

const DAY = 24 * 60 * 60 * 1000;

describe("sessions", () => {
  let fx: AuthFixture;
  beforeAll(async () => {
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  it("looks a session up by its cookie value and returns the member and role permissions", async () => {
    const { token } = await createSession(fx.deps, {
      memberId: fx.ownerId,
      ip: "203.0.113.5",
      userAgent: "t",
    });
    const found = await lookupSession(fx.deps, token);
    expect(found?.member.email).toBe("owner@example.com");
    expect(found?.role.key).toBe("owner");
    expect(found?.role.permissions).toContain("blog.view");
    expect(await lookupSession(fx.deps, "not-a-real-token")).toBeNull();
    expect(await lookupSession(fx.deps, "")).toBeNull();
  });

  it("stores only a hash of the token", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    const rows = await fx.db.select().from(sessions);
    expect(rows.some((r) => r.tokenHash === token)).toBe(false);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("ends after 7 days without use (idle expiry)", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    fx.clock.advance(IDLE_SESSION_MS - 1000);
    expect(await lookupSession(fx.deps, token)).not.toBeNull(); // use resets the idle timer
    fx.clock.advance(IDLE_SESSION_MS + 1000);
    expect(await lookupSession(fx.deps, token)).toBeNull();
  });

  it("ends 30 days after sign-in even when used every day", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    for (let day = 1; day <= 29; day++) {
      fx.clock.advance(DAY);
      expect(await lookupSession(fx.deps, token)).not.toBeNull();
    }
    fx.clock.advance(DAY + 1000);
    expect(ABSOLUTE_SESSION_MS).toBe(30 * DAY);
    expect(await lookupSession(fx.deps, token)).toBeNull();
  });

  it("stops working when the member is suspended, removed or all sessions are revoked", async () => {
    const id = await fx.addMember("second@example.com");
    const a = await createSession(fx.deps, { memberId: id });
    const b = await createSession(fx.deps, { memberId: id });
    expect(await lookupSession(fx.deps, a.token)).not.toBeNull();
    await fx.db.update(members).set({ status: "suspended" }).where(eq(members.id, id));
    expect(await lookupSession(fx.deps, a.token)).toBeNull();
    await fx.db.update(members).set({ status: "active" }).where(eq(members.id, id));
    await revokeAllSessions(fx.deps, id);
    expect(await lookupSession(fx.deps, a.token)).toBeNull();
    expect(await lookupSession(fx.deps, b.token)).toBeNull();
  });
});

describe("session cookie", () => {
  it("is HttpOnly, Secure and SameSite=Lax with a 30 day lifetime", () => {
    const cookie = buildSessionCookie("abc", { appUrl: "https://studio.example.com" });
    expect(cookie).toMatch(/^studio_session=abc;/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", `Max-Age=${30 * 24 * 3600}`]) {
      expect(cookie).toContain(flag);
    }
  });

  it("drops Secure only for http://localhost in development", () => {
    expect(buildSessionCookie("abc", { appUrl: "http://localhost:3000" })).not.toContain("Secure");
    expect(buildSessionCookie("abc", { appUrl: "http://127.0.0.1:3000" })).not.toContain("Secure");
    expect(buildSessionCookie("abc", { appUrl: "http://studio.example.com" })).toContain("Secure");
    expect(buildSessionCookie("abc", { appUrl: "http://localhost:3000" })).toContain("HttpOnly");
  });
});

describe("forged requests", () => {
  let fx: AuthFixture;
  beforeAll(async () => {
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  async function signOutRequest(headers: Record<string, string>, token: string) {
    return handleSignOut(
      fx.deps,
      new Request(`${fx.deps.appUrl}/api/auth/sign-out`, {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE}=${token}`, ...headers },
      }),
    );
  }

  it("refuses a cross-origin POST with 403 and changes nothing", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    const found = await lookupSession(fx.deps, token);
    const csrf = csrfTokenFor(found!.session.csrfSecret);
    const res = await signOutRequest({ origin: "https://evil.example.net", "x-csrf-token": csrf }, token);
    expect(res.status).toBe(403);
    expect(await lookupSession(fx.deps, token)).not.toBeNull();
  });

  it("refuses a POST with no Origin and no Referer", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    expect((await signOutRequest({}, token)).status).toBe(403);
    expect(await lookupSession(fx.deps, token)).not.toBeNull();
  });

  it("refuses a same-origin POST without a valid CSRF token", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    expect((await signOutRequest({ origin: fx.deps.appUrl }, token)).status).toBe(403);
    expect((await signOutRequest({ origin: fx.deps.appUrl, "x-csrf-token": "wrong" }, token)).status).toBe(
      403,
    );
    expect(await lookupSession(fx.deps, token)).not.toBeNull();
  });

  it("accepts a same-origin POST with the session's CSRF token and ends the session", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    const found = await lookupSession(fx.deps, token);
    const res = await signOutRequest(
      { origin: fx.deps.appUrl, "x-csrf-token": csrfTokenFor(found!.session.csrfSecret) },
      token,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await lookupSession(fx.deps, token)).toBeNull();
  });
});
