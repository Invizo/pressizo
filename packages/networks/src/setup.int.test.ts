import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { record } from "@studio/core/activity/record";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { createSession } from "@studio/core/auth/sessions";
import { createSecretBox } from "@studio/core/crypto/secrets";
import { createCredentialStore } from "@studio/core/credentials/store";
import { activityLog } from "@studio/core/db/schema";
import { guardRequest } from "@studio/core/rbac/guard";
import { createAccountsFixture, type AccountsFixture } from "./accounts/testing";
import { createMemoryCredentialStore } from "./credential-store";
import { wireCredentialStore } from "./credential-wiring";
import { clearSetup, saveSetup, type SetupDeps } from "./setup";

let fx: AccountsFixture;
let deps: SetupDeps;
const SECRET = "int-test-secret-value-98765";

beforeAll(async () => {
  fx = await createAccountsFixture({ configured: false });
  deps = {
    cfg: fx.cfg,
    store: createMemoryCredentialStore(),
    audit: (event) => record(fx.auth.db, event),
  };
});
afterAll(() => fx.close());

/** What the route does: the one guard, then the service. */
async function put(token: string, csrf: string, network: "x" | "facebook", body: Record<string, unknown>) {
  const request = new Request(`${fx.auth.deps.appUrl}/api/accounts/setup/${network}`, {
    method: "PUT",
    headers: { origin: fx.auth.deps.appUrl, cookie: `studio_session=${token}`, "x-csrf-token": csrf },
  });
  const guard = await guardRequest(fx.auth.deps, request, "workspace.setup");
  if (!guard.ok) return { status: guard.response.status };
  const result = await saveSetup(deps, { memberId: guard.session.member.id }, network, body);
  return { status: result.ok ? 200 : result.status, result };
}

async function sessionFor(memberId: string) {
  const { token, session } = await createSession(fx.auth.deps, { memberId });
  return { token, csrf: csrfTokenFor(session.csrfSecret) };
}

describe("network setup, behind the guard", () => {
  it("an Owner saves X and the secret is encrypted away from the activity log", async () => {
    const owner = await sessionFor(fx.auth.ownerId);
    const out = await put(owner.token, owner.csrf, "x", { clientId: "x-id-1", clientSecret: SECRET });
    expect(out.status).toBe(200);
    expect(await deps.store.get("x")).toEqual({ clientId: "x-id-1", clientSecret: SECRET });
    const rows = await fx.auth.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, "network.setup_changed"));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(SECRET);
  });

  it("a missing secret saves nothing and names the field", async () => {
    const owner = await sessionFor(fx.auth.ownerId);
    const out = await put(owner.token, owner.csrf, "facebook", { clientId: "meta-1", clientSecret: "" });
    expect(out.status).toBe(422);
    expect(out.result && !out.result.ok && out.result.field).toBe("clientSecret");
    expect(await deps.store.get("meta")).toBeNull();
  });

  it("a Social manager's save is refused with 403 and nothing is stored", async () => {
    const manager = await fx.addSocialManager("manager@example.com", null);
    const s = await sessionFor(manager.memberId);
    const out = await put(s.token, s.csrf, "facebook", { clientId: "meta-1", clientSecret: SECRET });
    expect(out.status).toBe(403);
    expect(await deps.store.get("meta")).toBeNull();
    const refused = await fx.auth.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, "access.refused"));
    expect(refused.length).toBeGreaterThan(0);
  });

  it("an Owner clears X and it is logged", async () => {
    const result = await clearSetup(deps, { memberId: fx.auth.ownerId }, "x");
    expect(result.ok).toBe(true);
    expect(await deps.store.get("x")).toBeNull();
    const rows = await fx.auth.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, "network.setup_cleared"));
    expect(rows).toHaveLength(1);
  });

  it("names the Owner in every entry when keys are saved and cleared, and never the keys", async () => {
    const box = createSecretBox({ current: 1, keys: { 1: randomBytes(32) } });
    const real: SetupDeps = {
      ...deps,
      store: wireCredentialStore(createCredentialStore({ db: fx.auth.db, box })),
    };
    const owner = {
      memberId: fx.auth.ownerId,
      email: "owner@example.com",
      name: "Test owner",
      ip: "203.0.113.7",
    };
    const saved = await saveSetup(real, owner, "facebook", { clientId: "m", clientSecret: SECRET });
    expect(saved.ok).toBe(true);
    expect((await clearSetup(real, owner, "facebook")).ok).toBe(true);

    const entries = await fx.auth.db.select().from(activityLog).where(eq(activityLog.targetId, "meta"));
    expect(entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(["credentials.saved", "credentials.cleared"]),
    );
    for (const entry of entries) {
      expect(entry).toMatchObject({
        memberId: fx.auth.ownerId,
        actorEmail: "owner@example.com",
        actorName: "Test owner",
        ip: "203.0.113.7",
      });
    }
    expect(JSON.stringify(await fx.auth.db.select().from(activityLog))).not.toContain(SECRET);
  });
});
