import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSecretBox } from "@studio/core/crypto/secrets";
import { createCredentialStore } from "@studio/core/credentials/store";
import { activityLog } from "@studio/core/db/schema";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "./testing";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { completeAppCreation, removeStoredApp, startAppCreation, type AppSetupDeps } from "./app-setup";
import { resolveGithubConfig } from "./config";
import { connectRepository, getConnection } from "./connection";
import { githubCredentialStore } from "./core-credential-store";
import { createMemoryCredentialStore, GITHUB_APP_GROUP, type CredentialStore } from "./credential-store";
import { handleWebhook } from "./webhook-handler";
import { signWebhookBody } from "./webhook";

let fx: GithubFixture;
beforeEach(async () => {
  resetAll();
  fx = await createGithubFixture();
});
afterEach(() => fx.close());

const setupWith = (store: CredentialStore): AppSetupDeps => ({
  db: fx.deps.db,
  store,
  apiUrl: fx.deps.config.apiUrl,
  webUrl: fx.deps.config.webUrl,
  appUrl: "http://localhost:3000",
  secret: "test-only-auth-secret-not-for-real-use-000",
  environmentComplete: false,
});

/** Goes through GitHub's manifest page as a browser does and hands the answer back to the Studio. */
async function createApp(setup: AppSetupDeps, actor: Parameters<typeof completeAppCreation>[1]) {
  const member = fx.auth.ownerId;
  const started = await startAppCreation(setup, member, null);
  if (!started.ok) throw new Error("not started");
  const res = await fetch(started.url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ manifest: started.manifest }).toString(),
  });
  const back = new URL(res.headers.get("location")!);
  return completeAppCreation(setup, actor, member, {
    code: back.searchParams.get("code"),
    state: back.searchParams.get("state"),
  });
}

/** The whole path with nothing in the environment: create through the manifest flow, then use the stored values. */
describe("a stored GitHub App drives connection and webhook", () => {
  it("connects a repository and verifies a webhook with the stored values", async () => {
    const store = createMemoryCredentialStore();
    const done = await createApp(setupWith(store), {
      memberId: fx.auth.ownerId,
      email: "owner@example.com",
      name: "Owner",
    });
    expect(done.ok).toBe(true);

    const env = {
      GITHUB_API_URL: fx.deps.config.apiUrl,
      GITHUB_WEB_URL: fx.deps.config.webUrl,
    } as Parameters<typeof resolveGithubConfig>[0];
    const resolved = await resolveGithubConfig(env, store);
    expect(resolved.source).toBe("stored");
    const deps = { ...fx.deps, config: resolved.config! };

    const connected = await connectRepository(deps, TEST_ACTOR, {
      installationId: "1001",
      repository: MOCK_REPO,
      branch: "main",
    });
    expect(connected.ok).toBe(true);
    expect(await getConnection(deps.db)).toMatchObject({ owner: "example-org", status: "connected" });

    const body = JSON.stringify({ zen: "ping" });
    const ok = await handleWebhook(deps, {
      event: "ping",
      signature: signWebhookBody(resolved.config!.webhookSecret, body),
      rawBody: body,
    });
    expect(ok.status).toBe(200);
    const bad = await handleWebhook(deps, {
      event: "ping",
      signature: signWebhookBody("another-secret", body),
      rawBody: body,
    });
    expect(bad.status).toBe(401);
  });
});

describe("the entries about the GitHub App's setup", () => {
  it("name the Owner when the App is created and when it is cleared, without a secret", async () => {
    const box = createSecretBox({ current: 1, keys: { 1: randomBytes(32) } });
    const store = githubCredentialStore(createCredentialStore({ db: fx.deps.db, box }));
    const setup = setupWith(store);
    const owner = {
      memberId: fx.auth.ownerId,
      email: "owner@example.com",
      name: "Test owner",
      ip: "203.0.113.7",
    };
    expect((await createApp(setup, owner)).ok).toBe(true);
    const stored = await store.get(GITHUB_APP_GROUP);
    if (!stored.ok) throw new Error("not stored");
    expect((await removeStoredApp(setup, owner)).ok).toBe(true);

    const entries = await fx.deps.db.select().from(activityLog);
    const about = entries.filter((e) => /^(credentials|github)\./.test(e.action));
    expect(about.map((e) => e.action).sort()).toEqual([
      "credentials.cleared",
      "credentials.saved",
      "github.app_created",
      "github.app_removed",
    ]);
    for (const entry of about) {
      expect(entry).toMatchObject({
        memberId: fx.auth.ownerId,
        actorEmail: "owner@example.com",
        actorName: "Test owner",
        ip: "203.0.113.7",
      });
    }
    const text = JSON.stringify(entries);
    for (const name of ["clientSecret", "webhookSecret", "privateKey"]) {
      expect(stored.values[name]).toBeTruthy();
      expect(text).not.toContain(stored.values[name]);
    }
  });
});
