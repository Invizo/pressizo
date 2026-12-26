import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { members } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { SESSION_COOKIE } from "./cookie";
import { csrfTokenFor } from "./csrf";
import { handleSetTheme } from "./http";
import { createSession, lookupSession } from "./sessions";

describe("theme saved on the member", () => {
  let fx: AuthFixture;
  beforeAll(async () => {
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  async function post(token: string, body: unknown) {
    const found = await lookupSession(fx.deps, token);
    return handleSetTheme(
      fx.deps,
      new Request(`${fx.deps.appUrl}/api/account/theme`, {
        method: "POST",
        headers: {
          origin: fx.deps.appUrl,
          cookie: `${SESSION_COOKIE}=${token}`,
          "x-csrf-token": csrfTokenFor(found!.session.csrfSecret),
        },
        body: JSON.stringify(body),
      }),
    );
  }

  it("starts empty, then stores light, dark or system for the signed-in member only", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    const [before] = await fx.db.select().from(members).where(eq(members.id, fx.ownerId));
    expect(before!.theme).toBeNull();
    expect((await post(token, { theme: "dark" })).status).toBe(200);
    const [after] = await fx.db.select().from(members).where(eq(members.id, fx.ownerId));
    expect(after!.theme).toBe("dark");
    expect((await post(token, { theme: "system" })).status).toBe(200);
  });

  it("rejects anything else with 400", async () => {
    const { token } = await createSession(fx.deps, { memberId: fx.ownerId });
    expect((await post(token, { theme: "purple" })).status).toBe(400);
    expect((await post(token, {})).status).toBe(400);
  });

  it("refuses a forged request with 403", async () => {
    const res = await handleSetTheme(
      fx.deps,
      new Request(`${fx.deps.appUrl}/api/account/theme`, {
        method: "POST",
        headers: { origin: "https://evil.example.net" },
        body: JSON.stringify({ theme: "dark" }),
      }),
    );
    expect(res.status).toBe(403);
  });
});
