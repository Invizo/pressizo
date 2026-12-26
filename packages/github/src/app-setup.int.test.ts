import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { createSession } from "@studio/core/auth/sessions";
import { activityLog, githubInstallations, members, repoConnection, roles } from "@studio/core/db/schema";
import { guardRequest } from "@studio/core/rbac/guard";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { expireManifestCodes } from "../../../tools/mock-servers/src/github/github";
import {
  completeAppCreation,
  githubAppStatus,
  removeStoredApp,
  startAppCreation,
  type AppSetupDeps,
} from "./app-setup";
import { createMemoryCredentialStore, GITHUB_APP_GROUP } from "./credential-store";
import { approveForTest, createGithubFixture, TEST_ACTOR, type GithubFixture } from "./testing";
import { signCreateState } from "./app-state";

let fx: GithubFixture;
let store: ReturnType<typeof createMemoryCredentialStore>;
let deps: AppSetupDeps;
const MEMBER = "11111111-1111-4111-8111-111111111111";
/** The App belongs to the signed-in person's own GitHub account. */
const OWN = null;
const actor = { ...TEST_ACTOR, memberId: null as string | null };

beforeAll(async () => {
  fx = await createGithubFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  store = createMemoryCredentialStore(() => fx.auth.clock.now);
  await fx.deps.db.delete(repoConnection);
  deps = {
    db: fx.deps.db,
    store,
    apiUrl: fx.deps.config.apiUrl,
    webUrl: fx.deps.config.webUrl,
    appUrl: "https://studio.example.com",
    secret: "test-only-auth-secret-not-for-real-use-000",
    environmentComplete: false,
    now: () => fx.auth.clock.now,
  };
});

/** What the person's browser does: POST the manifest form to GitHub, then follow the redirect back. */
async function browserTrip(started: { url: string; manifest: string }) {
  const res = await fetch(started.url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ manifest: started.manifest }).toString(),
  });
  const back = new URL(res.headers.get("location")!);
  return { code: back.searchParams.get("code")!, state: back.searchParams.get("state") };
}

describe("creating the App", () => {
  it("stores the App's values encrypted-side and reports the setup as stored", async () => {
    const started = await startAppCreation(deps, MEMBER, OWN);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const trip = await browserTrip(started);
    const out = await completeAppCreation(deps, { ...actor, memberId: MEMBER }, MEMBER, trip);
    expect(out).toMatchObject({ ok: true, webhookActive: true });
    const read = await store.get(GITHUB_APP_GROUP);
    expect(read.ok && Object.keys(read.values).sort()).toEqual([
      "appId",
      "clientId",
      "clientSecret",
      "privateKey",
      "slug",
      "webhookActive",
      "webhookSecret",
    ]);
    if (read.ok) {
      expect(read.values.appId).toBe("12345");
      expect(read.values.privateKey).toContain("BEGIN RSA PRIVATE KEY");
    }
    const status = await githubAppStatus(deps);
    expect(status).toMatchObject({
      source: "stored",
      slug: expect.stringMatching(/^pressizo-[0-9a-f]{4}$/),
      webhookActive: true,
    });
    expect(JSON.stringify(status)).not.toContain("BEGIN");
  });

  it("creates the App without a webhook on a localhost address", async () => {
    deps.appUrl = "http://localhost:3000";
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    expect(JSON.parse(started.manifest)).not.toHaveProperty("hook_attributes");
    const trip = await browserTrip(started);
    const out = await completeAppCreation(deps, { ...actor, memberId: MEMBER }, MEMBER, trip);
    expect(out).toMatchObject({ ok: true, webhookActive: false });
    expect(await githubAppStatus(deps)).toMatchObject({ webhookActive: false });
  });

  it("creates the App with an active webhook on localhost when a public webhook address is set", async () => {
    deps.appUrl = "http://localhost:3010";
    deps.webhookBaseUrl = "https://tunnel.example.com";
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    expect(started.webhookActive).toBe(true);
    expect(JSON.parse(started.manifest).hook_attributes.url).toBe(
      "https://tunnel.example.com/api/github/webhook",
    );
    const trip = await browserTrip(started);
    const out = await completeAppCreation(deps, { ...actor, memberId: MEMBER }, MEMBER, trip);
    expect(out).toMatchObject({ ok: true, webhookActive: true });
    expect(await githubAppStatus(deps)).toMatchObject({ webhookActive: true });
  });

  it("stores nothing when the state is missing, foreign or expired", async () => {
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    const trip = await browserTrip(started);
    const me = { ...actor, memberId: MEMBER };
    for (const state of [
      null,
      "garbage",
      signCreateState(deps.secret, "someone-else", fx.auth.clock.now),
      signCreateState(deps.secret, MEMBER, new Date(fx.auth.clock.now.getTime() - 2 * 3600_000)),
    ]) {
      const out = await completeAppCreation(deps, me, MEMBER, { code: trip.code, state });
      expect(out).toMatchObject({ ok: false, code: "state" });
    }
    expect((await store.status(GITHUB_APP_GROUP)).set).toBe(false);
  });

  it("stores nothing when GitHub refuses the code (more than an hour passed)", async () => {
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    const trip = await browserTrip(started);
    expireManifestCodes();
    const out = await completeAppCreation(deps, { ...actor, memberId: MEMBER }, MEMBER, trip);
    expect(out).toMatchObject({ ok: false, code: "expired" });
    expect((await store.status(GITHUB_APP_GROUP)).set).toBe(false);
  });

  it("does not let one code be used twice", async () => {
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    const trip = await browserTrip(started);
    const me = { ...actor, memberId: MEMBER };
    expect((await completeAppCreation(deps, me, MEMBER, trip)).ok).toBe(true);
    await store.clear(GITHUB_APP_GROUP, me);
    expect(await completeAppCreation(deps, me, MEMBER, trip)).toMatchObject({ ok: false, code: "expired" });
  });

  it("refuses to start when the server's environment already holds the App", async () => {
    deps.environmentComplete = true;
    expect(await startAppCreation(deps, MEMBER, OWN)).toMatchObject({ ok: false, code: "exists" });
    expect(await githubAppStatus(deps)).toMatchObject({ source: "environment" });
  });

  it("refuses to start when an App is already stored, and to finish over it", async () => {
    const me = { ...actor, memberId: MEMBER };
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    const trip = await browserTrip(started);
    await completeAppCreation(deps, me, MEMBER, trip);
    expect(await startAppCreation(deps, MEMBER, OWN)).toMatchObject({ ok: false, code: "exists" });
  });

  it("creates the App in the organization that will own it, installable on any account", async () => {
    const started = await startAppCreation(deps, MEMBER, "https://github.com/example-org");
    if (!started.ok) throw new Error("not started");
    expect(new URL(started.url).pathname).toMatch(/\/organizations\/example-org\/settings\/apps\/new$/);
    expect(JSON.parse(started.manifest).public).toBe(true);
    const trip = await browserTrip(started);
    const out = await completeAppCreation(deps, { ...actor, memberId: MEMBER }, MEMBER, trip);
    expect(out).toMatchObject({ ok: true });
    expect(await githubAppStatus(deps)).toMatchObject({ source: "stored" });
  });

  it("creates the App on the Owner's own account when that is the choice", async () => {
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    const url = new URL(started.url);
    expect(url.pathname).toMatch(/\/settings\/apps\/new$/);
    expect(url.pathname).not.toContain("/organizations/");
    expect(JSON.parse(started.manifest).public).toBe(true);
  });

  it.each<[unknown, string]>([
    ["", "an empty name"],
    ["../settings", "a path"],
    [undefined, "no answer"],
    [7, "a number"],
  ])("refuses %j (%s) instead of falling back to the own account", async (organization, _why) => {
    expect(await startAppCreation(deps, MEMBER, organization)).toMatchObject({
      ok: false,
      code: "organization",
      message: expect.stringContaining("Enter the organization's name"),
    });
  });

  it("says the saved setup cannot be read when the key changed, and allows creating again", async () => {
    const me = { ...actor, memberId: MEMBER };
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    await completeAppCreation(deps, me, MEMBER, await browserTrip(started));
    store.corrupt(GITHUB_APP_GROUP);
    expect(await githubAppStatus(deps)).toMatchObject({ source: "unreadable" });
    expect(await startAppCreation(deps, MEMBER, OWN)).toMatchObject({ ok: true });
  });

  it("writes an activity entry naming the group and no value", async () => {
    const owner = fx.auth.ownerId;
    const started = await startAppCreation(deps, owner, OWN);
    if (!started.ok) throw new Error("not started");
    const trip = await browserTrip(started);
    await completeAppCreation(
      deps,
      { memberId: owner, email: "owner@example.com", name: "Owner" },
      owner,
      trip,
    );
    const rows = await fx.deps.db.select().from(activityLog).where(eq(activityLog.memberId, owner));
    const created = rows.filter((r) => r.action === "github.app_created");
    expect(created).toHaveLength(1);
    const text = JSON.stringify(created[0]);
    expect(text).toContain("github_app");
    const read = await store.get(GITHUB_APP_GROUP);
    if (!read.ok) throw new Error("nothing stored");
    for (const secret of [read.values.privateKey, read.values.webhookSecret, read.values.clientSecret])
      expect(text).not.toContain(secret);
  });
});

describe("removing the stored App", () => {
  it("clears it and logs it", async () => {
    const owner = fx.auth.ownerId;
    const me = { memberId: owner, email: "owner@example.com", name: "Owner" };
    const started = await startAppCreation(deps, owner, OWN);
    if (!started.ok) throw new Error("not started");
    await completeAppCreation(deps, me, owner, await browserTrip(started));
    await approveForTest(fx.deps);
    expect(await removeStoredApp(deps, me)).toEqual({ ok: true });
    expect(await githubAppStatus(deps)).toMatchObject({ source: "none" });
    // The approvals were given to that App's installations.
    expect(await fx.deps.db.select().from(githubInstallations)).toEqual([]);
    const rows = await fx.deps.db.select().from(activityLog).where(eq(activityLog.memberId, owner));
    expect(rows.filter((r) => r.action === "github.app_removed")).toHaveLength(1);
  });

  it("is refused while a repository is connected", async () => {
    const me = { ...actor, memberId: MEMBER };
    const started = await startAppCreation(deps, MEMBER, OWN);
    if (!started.ok) throw new Error("not started");
    await completeAppCreation(deps, me, MEMBER, await browserTrip(started));
    await fx.deps.db.insert(repoConnection).values({
      installationId: "1001",
      owner: "example-org",
      repo: "example-store",
      branch: "main",
      status: "connected",
    });
    await approveForTest(fx.deps);
    expect(await removeStoredApp(deps, me)).toMatchObject({ ok: false, code: "connected" });
    expect((await store.status(GITHUB_APP_GROUP)).set).toBe(true);
    expect(await fx.deps.db.select().from(githubInstallations)).toHaveLength(1);
  });

  it("is refused when the values come from the environment", async () => {
    deps.environmentComplete = true;
    expect(await removeStoredApp(deps, { ...actor })).toMatchObject({ ok: false, code: "environment" });
  });
});

describe("who may create it", () => {
  it("answers an Admin's request with 403 and records the refusal", async () => {
    const id = await fx.auth.addMember("admin@example.com");
    const [role] = await fx.auth.db.select().from(roles).where(eq(roles.builtInKey, "admin"));
    await fx.auth.db.update(members).set({ roleId: role!.id }).where(eq(members.id, id));
    const { token, session } = await createSession(fx.auth.deps, { memberId: id });
    const request = new Request(`${fx.auth.deps.appUrl}/api/github/app/create`, {
      method: "POST",
      headers: {
        origin: fx.auth.deps.appUrl,
        cookie: `studio_session=${token}`,
        "x-csrf-token": csrfTokenFor(session.csrfSecret),
      },
    });
    const out = await guardRequest(fx.auth.deps, request, "workspace.setup");
    expect(!out.ok && out.response.status).toBe(403);
    const logged = await fx.deps.db.select().from(activityLog);
    expect(logged.some((r) => r.memberId === id && /refus|denied/i.test(r.action))).toBe(true);
  });

  it("lets the Owner through", async () => {
    const { token, session } = await createSession(fx.auth.deps, { memberId: fx.auth.ownerId });
    const request = new Request(`${fx.auth.deps.appUrl}/api/github/app/create`, {
      method: "POST",
      headers: {
        origin: fx.auth.deps.appUrl,
        cookie: `studio_session=${token}`,
        "x-csrf-token": csrfTokenFor(session.csrfSecret),
      },
    });
    expect((await guardRequest(fx.auth.deps, request, "workspace.setup")).ok).toBe(true);
  });
});
