import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { csrfTokenFor } from "../auth/csrf";
import { createSession } from "../auth/sessions";
import { activityLog, members, roles } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { guardRequest } from "./guard";

describe("refused requests are written to the activity log", () => {
  let fx: AuthFixture;
  let cookie: string;
  let csrf: string;
  beforeAll(async () => {
    fx = await createAuthFixture();
    const id = await fx.addMember("writer@example.com");
    const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
    await fx.db
      .update(members)
      .set({ roleId: role!.id, name: "Wanda Writer", appScope: ["gridora"] })
      .where(eq(members.id, id));
    const made = await createSession(fx.deps, { memberId: id });
    cookie = `studio_session=${made.token}`;
    csrf = csrfTokenFor(made.session.csrfSecret);
  });
  afterAll(async () => fx.close());

  const post = (path: string, headers: Record<string, string> = {}) =>
    new Request(`${fx.deps.appUrl}${path}`, {
      method: "POST",
      headers: {
        origin: fx.deps.appUrl,
        cookie,
        "x-csrf-token": csrf,
        "x-forwarded-for": "203.0.113.9",
        ...headers,
      },
    });
  const refusals = () =>
    fx.db.select().from(activityLog).where(eq(activityLog.action, "access.refused")).orderBy(activityLog.id);

  // Stands in for the publish route of group 11: any route that calls guardRequest logs the same way.
  async function publishRoute(request: Request): Promise<Response> {
    const g = await guardRequest(fx.deps, request, "blog.publish", { app: "gridora" });
    if (!g.ok) return g.response;
    return Response.json({ published: true });
  }

  it("a Writer's direct publish call gets 403 and one log entry with who, what, where", async () => {
    const res = await publishRoute(post("/api/posts/abc/publish"));
    expect(res.status).toBe(403);
    const rows = await refusals();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorEmail: "writer@example.com",
      actorName: "Wanda Writer",
      appSlug: "gridora",
      ip: "203.0.113.9",
      targetType: "request",
      targetLabel: "POST /api/posts/abc/publish",
    });
    expect(rows[0]!.details).toMatchObject({ permission: "blog.publish", status: 403, reason: "forbidden" });
  });

  it("an app outside the scope is refused with 404 and logged as such", async () => {
    const res = await guardRequest(fx.deps, post("/api/posts/x"), "blog.write", { app: "fraudguard" });
    expect(!res.ok && res.response.status).toBe(404);
    const last = (await refusals()).at(-1)!;
    expect(last.details).toMatchObject({ status: 404, reason: "not_found" });
    expect(last.appSlug).toBe("fraudguard");
  });

  it("a permitted request writes nothing", async () => {
    const before = (await refusals()).length;
    const res = await guardRequest(fx.deps, post("/api/posts/x"), "blog.write", { app: "gridora" });
    expect(res.ok).toBe(true);
    expect((await refusals()).length).toBe(before);
  });

  it("a signed-out request is refused with 401 and not logged (no member to attribute it to)", async () => {
    const before = (await refusals()).length;
    const res = await guardRequest(
      fx.deps,
      new Request(`${fx.deps.appUrl}/api/x`, { method: "GET" }),
      "blog.view",
    );
    expect(!res.ok && res.response.status).toBe(401);
    expect((await refusals()).length).toBe(before);
  });

  it("the log entry never holds the request body, cookie or token", async () => {
    await guardRequest(
      fx.deps,
      new Request(`${fx.deps.appUrl}/api/x?token=secret-value`, {
        method: "POST",
        headers: { origin: fx.deps.appUrl, cookie, "x-csrf-token": csrf },
        body: JSON.stringify({ body: "private text" }),
      }),
      "workspace.members",
    );
    const text = JSON.stringify((await refusals()).at(-1));
    expect(text).not.toContain("secret-value");
    expect(text).not.toContain("private text");
    expect(text).not.toContain(csrf);
    expect(text).not.toContain("studio_session");
  });

  it("a refused request does not fail when the log cannot be written", async () => {
    const broken = {
      ...fx.deps,
      db: new Proxy(fx.db, {
        get: (target, prop, receiver) =>
          prop === "insert"
            ? () => {
                throw new Error("down");
              }
            : Reflect.get(target, prop, receiver),
      }),
    };
    const res = await guardRequest(broken, post("/api/x"), "blog.publish");
    expect(!res.ok && res.response.status).toBe(403);
  });
});
