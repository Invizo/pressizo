import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { csrfTokenFor } from "../auth/csrf";
import { handleRevokeOtherSessions, handleRevokeSession } from "../auth/http";
import { createSession, lookupSession } from "../auth/sessions";
import { activityLog, roles } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { authorize } from "./authorize";
import { guardRequest } from "./guard";
import { PERMISSIONS } from "./permissions";
import { endPreview, startPreview } from "./preview";

describe("role preview", () => {
  let fx: AuthFixture;
  let token: string;
  let csrf: string;
  let writerId: string;
  beforeAll(async () => {
    fx = await createAuthFixture();
    const made = await createSession(fx.deps, { memberId: fx.ownerId });
    token = made.token;
    csrf = csrfTokenFor(made.session.csrfSecret);
    const [w] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "writer"));
    writerId = w!.id;
  });
  afterAll(async () => fx.close());

  const req = (path: string) =>
    new Request(`${fx.deps.appUrl}${path}`, {
      method: "POST",
      headers: {
        origin: fx.deps.appUrl,
        cookie: `studio_session=${token}`,
        "x-csrf-token": csrf,
      },
    });

  it("starts as Writer: the Owner now has exactly the Writer's permissions", async () => {
    const before = (await lookupSession(fx.deps, token))!;
    expect(await startPreview(fx.deps, before, writerId, null)).toMatchObject({
      ok: true,
      roleName: "Writer",
    });
    const session = (await lookupSession(fx.deps, token))!;
    expect(session.preview?.name).toBe("Writer");
    // Permissions as seen by the navigation and pages: the Writer's set, nothing of the Owner's.
    const reads = PERMISSIONS.filter((p) => authorize(session, p, { mutation: false }).ok);
    expect(reads).toEqual([
      "blog.view",
      "blog.write",
      "blog.upload",
      "social.draft",
      "marketing.tasks",
      "marketing.docs",
      "ai.use",
    ]);
  });

  it("refuses every change in preview, even ones the Owner and the Writer both hold, with the banner words", async () => {
    for (const permission of PERMISSIONS) {
      const out = await guardRequest(fx.deps, req("/api/x"), permission, { app: "gridora" });
      expect(out.ok, permission).toBe(false);
      if (!out.ok) {
        expect(out.response.status).toBe(403);
        const body = (await out.response.json()) as { error: string; message: string };
        expect(["preview_read_only", "forbidden"]).toContain(body.error);
        if (permission === "blog.write") expect(body.message).toMatch(/Previewing as Writer/);
      }
    }
  });

  it("signs no session out either, which the Settings page offers no button for", async () => {
    const other = await createSession(fx.deps, { memberId: fx.ownerId });
    for (const handle of [handleRevokeSession, handleRevokeOtherSessions]) {
      const res = await handle(fx.deps, req("/api/account/sessions/revoke"));
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: "preview_read_only" });
    }
    expect(await lookupSession(fx.deps, other.token)).not.toBeNull();
  });

  it("the real role can still leave the preview", async () => {
    const out = await guardRequest(fx.deps, req("/api/account/preview/exit"), "workspace.roles", {
      realRole: true,
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      await endPreview(fx.deps, out.session, null);
    }
    const after = (await lookupSession(fx.deps, token))!;
    expect(after.preview).toBeNull();
    expect(authorize(after, "blog.publish").ok).toBe(true);
  });

  it("logs the start and the end, and an unknown role is 404", async () => {
    const session = (await lookupSession(fx.deps, token))!;
    expect(await startPreview(fx.deps, session, "11111111-1111-4111-8111-111111111111", null)).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await startPreview(fx.deps, session, "nope", null)).toMatchObject({ status: 404 });
    const actions = (await fx.db.select().from(activityLog)).map((r) => r.action);
    expect(actions).toContain("role.preview_started");
    expect(actions).toContain("role.preview_ended");
  });
});
