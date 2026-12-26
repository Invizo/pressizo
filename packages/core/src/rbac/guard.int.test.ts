import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { csrfTokenFor } from "../auth/csrf";
import { createSession } from "../auth/sessions";
import { members, roles } from "../db/schema";
import { createAccessToken } from "../tools/tokens";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { guardRequest } from "./guard";

describe("guardRequest", () => {
  let fx: AuthFixture;
  let writer: { token: string; csrf: string };
  beforeAll(async () => {
    fx = await createAuthFixture();
    const id = await fx.addMember("writer@example.com");
    const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
    await fx.db
      .update(members)
      .set({ roleId: role!.id, appScope: ["gridora"] })
      .where(eq(members.id, id));
    const { token, session } = await createSession(fx.deps, { memberId: id });
    writer = { token, csrf: csrfTokenFor(session.csrfSecret) };
  });
  afterAll(async () => fx.close());

  const req = (method: string, headers: Record<string, string> = {}) =>
    new Request(`${fx.deps.appUrl}/api/x`, {
      method,
      headers: { origin: fx.deps.appUrl, cookie: `studio_session=${writer.token}`, ...headers },
    });

  it("lets a permitted read through without a CSRF token", async () => {
    const out = await guardRequest(fx.deps, req("GET"), "blog.view", { app: "gridora" });
    expect(out.ok).toBe(true);
  });

  it("answers 401 with no cookie", async () => {
    const out = await guardRequest(fx.deps, new Request(`${fx.deps.appUrl}/api/x`), "blog.view");
    expect(!out.ok && out.response.status).toBe(401);
  });

  it("answers 401 to an access token, which only the API and MCP accept", async () => {
    const made = await createAccessToken(
      fx.deps,
      { memberId: fx.ownerId, email: "owner@example.com", name: "Owner", ip: null, appScope: null },
      { name: "Script", scopes: ["read", "write", "publish"], days: 1, apps: null },
    );
    if (!made.ok) throw new Error(made.message);
    for (const headers of [
      { authorization: `Bearer ${made.token}` },
      { cookie: `studio_session=${made.token}` },
    ] as Record<string, string>[]) {
      const request = new Request(`${fx.deps.appUrl}/api/x`, { headers });
      const out = await guardRequest(fx.deps, request, "blog.view");
      expect(!out.ok && out.response.status).toBe(401);
    }
  });

  it("a change needs the CSRF token: 403 without it", async () => {
    const out = await guardRequest(fx.deps, req("POST"), "blog.write", { app: "gridora" });
    expect(!out.ok && out.response.status).toBe(403);
  });

  it("a Writer's publish is 403, a permitted write passes, another app is 404", async () => {
    const h = { "x-csrf-token": writer.csrf };
    const publish = await guardRequest(fx.deps, req("POST", h), "blog.publish", { app: "gridora" });
    expect(!publish.ok && publish.response.status).toBe(403);
    expect((await guardRequest(fx.deps, req("POST", h), "blog.write", { app: "gridora" })).ok).toBe(true);
    const other = await guardRequest(fx.deps, req("POST", h), "blog.write", { app: "fraudguard" });
    expect(!other.ok && other.response.status).toBe(404);
  });

  it("a list of permissions passes with any one of them, and is 403 with none", async () => {
    const h = { "x-csrf-token": writer.csrf };
    const one = await guardRequest(fx.deps, req("POST", h), ["blog.publish", "blog.write"]);
    expect(one.ok).toBe(true);
    const none = await guardRequest(fx.deps, req("POST", h), ["blog.publish", "workspace.roles"]);
    expect(!none.ok && none.response.status).toBe(403);
    // Holding one of them does not skip the CSRF check.
    const noToken = await guardRequest(fx.deps, req("POST"), ["blog.publish", "blog.write"]);
    expect(!noToken.ok && noToken.response.status).toBe(403);
  });
});
