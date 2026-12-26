import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { members, roles } from "../db/schema";
import { lookupSession } from "../auth/sessions";
import { PERMISSIONS } from "../rbac/permissions";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { handleInviteAccept, handleInviteRequestCode } from "./http";
import { createInvite } from "./invites";

describe("invite routes (public)", () => {
  let fx: AuthFixture;
  let token: string;
  beforeAll(async () => {
    fx = await createAuthFixture();
    const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
    await createInvite(
      fx.deps,
      {
        memberId: fx.ownerId,
        roleKey: "owner",
        permissions: PERMISSIONS,
        email: "owner@example.com",
        name: "Olive",
        appScope: null,
      },
      { email: "route@example.com", roleId: role!.id },
    );
    token = fx.mailer.to("route@example.com")[0]!.text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1]!;
  });
  afterAll(async () => fx.close());

  const post = (path: string, body: unknown, origin: string = fx.deps.appUrl) =>
    new Request(`${fx.deps.appUrl}${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("another origin is refused and nothing is sent", async () => {
    const res = await handleInviteRequestCode(
      fx.deps,
      post("/api/invite/request-code", { token }, "https://evil.example.net"),
    );
    expect(res.status).toBe(403);
    expect(fx.mailer.to("route@example.com")).toHaveLength(1);
  });

  it("a garbage body is a 400; an unknown link is a 410", async () => {
    const bad = new Request(`${fx.deps.appUrl}/api/invite/accept`, {
      method: "POST",
      headers: { origin: fx.deps.appUrl },
      body: "{",
    });
    expect((await handleInviteAccept(fx.deps, bad)).status).toBe(400);
    const gone = await handleInviteRequestCode(fx.deps, post("/api/invite/request-code", { token: "nope" }));
    expect(gone.status).toBe(410);
  });

  it("request a code, accept with it, and the cookie resolves to the new member", async () => {
    expect((await handleInviteRequestCode(fx.deps, post("/api/invite/request-code", { token }))).status).toBe(
      200,
    );
    const code = fx.mailer.lastCode("route@example.com");
    const wrong = await handleInviteAccept(
      fx.deps,
      post("/api/invite/accept", { token, code: code === "000000" ? "111111" : "000000" }),
    );
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    const ok = await handleInviteAccept(fx.deps, post("/api/invite/accept", { token, code }));
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    const session = await lookupSession(fx.deps, cookie.match(/studio_session=([^;]+)/)![1]);
    expect(session?.member.email).toBe("route@example.com");
    const [row] = await fx.db.select().from(members).where(eq(members.email, "route@example.com"));
    expect(row?.status).toBe("active");
  });
});
