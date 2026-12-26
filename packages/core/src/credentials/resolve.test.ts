import { describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { resolveGroup, withStoredCredentials } from "./resolve";
import type { StoredGet } from "./store";

const base = {
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://x@localhost/x",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  AUTH_SECRET: "a".repeat(32),
  WORKSPACE_TIME_ZONE: "Europe/Berlin",
  SMTP_HOST: "localhost",
  MAIL_FROM: "studio@example.com",
  S3_ENDPOINT: "http://localhost:9000",
  S3_BUCKET: "b",
  S3_ACCESS_KEY_ID: "k",
  S3_SECRET_ACCESS_KEY: "s",
};
const stored = (values: Record<string, string>): StoredGet => ({
  state: "set",
  values,
  updatedAt: new Date(),
});
const none: StoredGet = { state: "none" };

describe("resolveGroup precedence", () => {
  it("the environment wins when the whole set is there, and stored values are ignored", () => {
    const r = resolveGroup(
      "x",
      { X_CLIENT_ID: "env-id", X_CLIENT_SECRET: "env-secret" },
      stored({ clientId: "db-id", clientSecret: "db-secret" }),
    );
    expect(r).toMatchObject({
      source: "environment",
      values: { clientId: "env-id", clientSecret: "env-secret" },
    });
  });
  it("a partial environment does not count: the stored pair is used whole", () => {
    const r = resolveGroup(
      "x",
      { X_CLIENT_ID: "env-id" },
      stored({ clientId: "db-id", clientSecret: "db-secret" }),
    );
    expect(r).toMatchObject({ source: "stored", values: { clientId: "db-id", clientSecret: "db-secret" } });
  });
  it("stored only", () => {
    expect(resolveGroup("linkedin", {}, stored({ clientId: "a", clientSecret: "b" })).source).toBe("stored");
  });
  it("none when nothing is set, and a partial environment alone is none", () => {
    expect(resolveGroup("linkedin", {}, none)).toMatchObject({ source: "none", values: {} });
    expect(resolveGroup("linkedin", { LINKEDIN_CLIENT_ID: "only" }, none).source).toBe("none");
  });
  it("whitespace counts as empty", () => {
    expect(resolveGroup("x", { X_CLIENT_ID: " ", X_CLIENT_SECRET: "s" }, none).source).toBe("none");
  });
  it("an unreadable stored group is none and flagged; a complete environment still wins", () => {
    const bad: StoredGet = { state: "unreadable", updatedAt: new Date() };
    expect(resolveGroup("meta", {}, bad)).toMatchObject({ source: "none", unreadable: true });
    expect(resolveGroup("meta", { META_APP_ID: "a", META_APP_SECRET: "b" }, bad).source).toBe("environment");
  });
  it("github_app needs all four main variables; the client pair is optional", () => {
    const env = {
      GITHUB_APP_ID: "1",
      GITHUB_APP_SLUG: "s",
      GITHUB_APP_PRIVATE_KEY: "k",
      GITHUB_WEBHOOK_SECRET: "w",
    };
    expect(resolveGroup("github_app", env, none).source).toBe("environment");
    expect(resolveGroup("github_app", { ...env, GITHUB_WEBHOOK_SECRET: "" }, none).source).toBe("none");
  });
});

describe("withStoredCredentials", () => {
  const store = (map: Record<string, StoredGet>) => ({ get: async (g: string) => map[g] ?? none });

  it("fills the environment-shaped fields from stored values so existing readers work unchanged", async () => {
    const cfg = loadConfig(base);
    const out = await withStoredCredentials(
      cfg,
      store({ meta: stored({ clientId: "meta-id", clientSecret: "meta-secret" }) }),
    );
    expect(out.META_APP_ID).toBe("meta-id");
    expect(out.META_APP_SECRET).toBe("meta-secret");
    expect(out.X_CLIENT_ID).toBeUndefined();
  });
  it("replaces a partial environment with the stored pair, and leaves a complete environment alone", async () => {
    const cfg = loadConfig({
      ...base,
      X_CLIENT_ID: "env-only",
      LINKEDIN_CLIENT_ID: "li",
      LINKEDIN_CLIENT_SECRET: "li-s",
    });
    const out = await withStoredCredentials(
      cfg,
      store({
        x: stored({ clientId: "db-id", clientSecret: "db-s" }),
        linkedin: stored({ clientId: "db-li", clientSecret: "db-li-s" }),
      }),
    );
    expect(out.X_CLIENT_ID).toBe("db-id");
    expect(out.X_CLIENT_SECRET).toBe("db-s");
    expect(out.LINKEDIN_CLIENT_ID).toBe("li");
  });
});
