import { describe, expect, it } from "vitest";
import { githubConfigFrom, githubEnvironmentComplete, resolveGithubConfig } from "./config";
import { createMemoryCredentialStore, GITHUB_APP_GROUP } from "./credential-store";

const base = {
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_WEB_URL: "https://github.com",
  GITHUB_APP_ID: undefined,
  GITHUB_APP_SLUG: undefined,
  GITHUB_APP_PRIVATE_KEY: undefined,
  GITHUB_WEBHOOK_SECRET: undefined,
} as Parameters<typeof githubConfigFrom>[0];
const env = {
  ...base,
  GITHUB_APP_ID: "7",
  GITHUB_APP_SLUG: "env-app",
  GITHUB_APP_PRIVATE_KEY: "env-key\\nline",
  GITHUB_WEBHOOK_SECRET: "env-hook",
};
const stored = {
  appId: "42",
  slug: "stored-app",
  privateKey: "stored-key",
  webhookSecret: "stored-hook",
  clientId: "c",
  clientSecret: "s",
  webhookActive: "true",
};
const actor = { memberId: null };

describe("resolveGithubConfig: environment, then stored, then not set up", () => {
  it("uses the environment when the full set is present, ignoring stored values", async () => {
    const store = createMemoryCredentialStore();
    await store.save(GITHUB_APP_GROUP, stored, actor);
    const r = await resolveGithubConfig(env, store);
    expect(r.source).toBe("environment");
    expect(r.config).toMatchObject({ appId: "7", appSlug: "env-app", webhookSecret: "env-hook" });
    expect(r.config?.privateKey).toBe("env-key\nline");
    expect(githubEnvironmentComplete(env)).toBe(true);
  });

  it("uses the stored set when the environment is partial", async () => {
    const store = createMemoryCredentialStore();
    await store.save(GITHUB_APP_GROUP, stored, actor);
    const partial = { ...base, GITHUB_APP_ID: "7" };
    const r = await resolveGithubConfig(partial, store);
    expect(r.source).toBe("stored");
    expect(r.config).toMatchObject({ appId: "42", appSlug: "stored-app", privateKey: "stored-key" });
    expect(githubEnvironmentComplete(partial)).toBe(false);
  });

  it("keeps the environment's addresses for a stored App", async () => {
    const store = createMemoryCredentialStore();
    await store.save(GITHUB_APP_GROUP, stored, actor);
    const r = await resolveGithubConfig({ ...base, GITHUB_API_URL: "http://mock/github/" }, store);
    expect(r.config?.apiUrl).toBe("http://mock/github");
  });

  it("is not set up with neither", async () => {
    expect(await resolveGithubConfig(base, createMemoryCredentialStore())).toEqual({
      config: null,
      source: "none",
    });
  });

  it("is not set up, and says why, when the stored values cannot be opened", async () => {
    const store = createMemoryCredentialStore();
    await store.save(GITHUB_APP_GROUP, stored, actor);
    store.corrupt(GITHUB_APP_GROUP);
    expect(await resolveGithubConfig(base, store)).toEqual({ config: null, source: "unreadable" });
  });

  it("treats an incomplete stored set as not set up", async () => {
    const store = createMemoryCredentialStore();
    await store.save(GITHUB_APP_GROUP, { appId: "42" }, actor);
    expect((await resolveGithubConfig(base, store)).config).toBeNull();
  });
});
