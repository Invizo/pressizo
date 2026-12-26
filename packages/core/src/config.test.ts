import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, PROVIDER_URLS } from "./config";

const KEY = Buffer.alloc(32, 7).toString("base64");

function baseEnv(): Record<string, string | undefined> {
  return {
    NODE_ENV: "development",
    APP_URL: "http://localhost:3000",
    DATABASE_URL: "postgres://studio:studio@localhost:5432/studio",
    OWNER_EMAIL: "owner@example.com",
    ENCRYPTION_KEY: KEY,
    AUTH_SECRET: "a".repeat(40),
    WORKSPACE_TIME_ZONE: "Asia/Dhaka",
    SMTP_HOST: "localhost",
    SMTP_PORT: "1025",
    MAIL_FROM: "Pressizo <studio@example.com>",
    S3_ENDPOINT: "http://localhost:9000",
    S3_BUCKET: "studio-media",
    S3_ACCESS_KEY_ID: "minio",
    S3_SECRET_ACCESS_KEY: "minio-secret",
  };
}

function errorOf(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("expected loadConfig to throw");
}

describe("loadConfig", () => {
  it("accepts a valid environment and applies defaults", () => {
    const config = loadConfig(baseEnv());
    expect(config.DATABASE_URL).toContain("postgres://");
    expect(config.ENCRYPTION_KEY.length).toBe(32);
    expect(config.WORKSPACE_TIME_ZONE).toBe("Asia/Dhaka");
    expect(config.ENCRYPTION_KEY_VERSION).toBe(1);
    expect(config.SMTP_PORT).toBe(1025);
    expect(config.S3_FORCE_PATH_STYLE).toBe(true);
    expect(config.BLUESKY_ENABLED).toBe(true);
  });

  it("starts with every GitHub and social network connection variable unset", () => {
    const config = loadConfig(baseEnv());
    for (const name of [
      "GITHUB_APP_ID",
      "GITHUB_APP_SLUG",
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_WEBHOOK_SECRET",
      "X_CLIENT_ID",
      "X_CLIENT_SECRET",
      "LINKEDIN_CLIENT_ID",
      "LINKEDIN_CLIENT_SECRET",
      "META_APP_ID",
      "META_APP_SECRET",
      "THREADS_APP_ID",
      "THREADS_APP_SECRET",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
    ] as const) {
      expect(config[name], name).toBeUndefined();
    }
  });

  it("starts in production with the connection variables unset too", () => {
    expect(() => loadConfig({ ...baseEnv(), NODE_ENV: "production" })).not.toThrow();
  });

  it("marks the connection variables optional in .env.example", () => {
    const example = readFileSync(path.join(import.meta.dirname, "../../../.env.example"), "utf8");
    expect(example).toMatch(/GitHub App: OPTIONAL/);
    expect(example).toMatch(/client values are OPTIONAL/);
  });

  it.each([
    "DATABASE_URL",
    "APP_URL",
    "ENCRYPTION_KEY",
    "AUTH_SECRET",
    "SMTP_HOST",
    "MAIL_FROM",
    "S3_BUCKET",
  ])("names the missing required variable %s", (name) => {
    const env = baseEnv();
    delete env[name];
    const error = errorOf(env);
    expect(error.variables).toContain(name);
    expect(error.message).toContain(name);
  });

  it("LinkedIn posts as a profile unless told the app covers company pages, and takes nothing else", () => {
    expect(loadConfig(baseEnv()).LINKEDIN_ACCESS).toBe("profile");
    expect(loadConfig({ ...baseEnv(), LINKEDIN_ACCESS: "" }).LINKEDIN_ACCESS).toBe("profile");
    expect(loadConfig({ ...baseEnv(), LINKEDIN_ACCESS: "pages" }).LINKEDIN_ACCESS).toBe("pages");
    expect(errorOf({ ...baseEnv(), LINKEDIN_ACCESS: "all" }).variables).toEqual(["LINKEDIN_ACCESS"]);
  });

  it("takes an optional public address for webhooks", () => {
    expect(loadConfig(baseEnv()).WEBHOOK_BASE_URL).toBeUndefined();
    expect(loadConfig({ ...baseEnv(), WEBHOOK_BASE_URL: "" }).WEBHOOK_BASE_URL).toBeUndefined();
    expect(loadConfig({ ...baseEnv(), WEBHOOK_BASE_URL: "https://t.example.com" }).WEBHOOK_BASE_URL).toBe(
      "https://t.example.com",
    );
    expect(errorOf({ ...baseEnv(), WEBHOOK_BASE_URL: "not a url" }).variables).toEqual(["WEBHOOK_BASE_URL"]);
  });

  it("rejects an ENCRYPTION_KEY that is not 32 bytes and says so", () => {
    const error = errorOf({ ...baseEnv(), ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") });
    expect(error.variables).toEqual(["ENCRYPTION_KEY"]);
    expect(error.message).toMatch(/ENCRYPTION_KEY.*32 bytes/);
  });

  it("rejects a previous encryption key of the wrong length", () => {
    const error = errorOf({ ...baseEnv(), ENCRYPTION_KEY_PREVIOUS: "short" });
    expect(error.variables).toEqual(["ENCRYPTION_KEY_PREVIOUS"]);
  });

  it("rejects an AUTH_SECRET shorter than 32 characters", () => {
    const error = errorOf({ ...baseEnv(), AUTH_SECRET: "too-short" });
    expect(error.variables).toEqual(["AUTH_SECRET"]);
  });

  it("refuses to start in production without OWNER_EMAIL", () => {
    const env: Record<string, string | undefined> = { ...baseEnv(), NODE_ENV: "production" };
    delete env.OWNER_EMAIL;
    const error = errorOf(env);
    expect(error.variables).toEqual(["OWNER_EMAIL"]);
    expect(error.message).toMatch(/OWNER_EMAIL.*production/);
  });

  it("rejects an OWNER_EMAIL that is not an address", () => {
    const error = errorOf({ ...baseEnv(), OWNER_EMAIL: "not-an-email" });
    expect(error.variables).toEqual(["OWNER_EMAIL"]);
  });

  it("allows development without OWNER_EMAIL", () => {
    const env = baseEnv();
    delete env.OWNER_EMAIL;
    expect(loadConfig(env).OWNER_EMAIL).toBeUndefined();
  });

  it("rejects an unknown time zone", () => {
    const error = errorOf({ ...baseEnv(), WORKSPACE_TIME_ZONE: "Mars/Olympus" });
    expect(error.variables).toEqual(["WORKSPACE_TIME_ZONE"]);
  });

  it.each([undefined, "", "  "])("starts without a time zone (%j): it is chosen in Settings", (zone) => {
    expect(loadConfig({ ...baseEnv(), WORKSPACE_TIME_ZONE: zone }).WORKSPACE_TIME_ZONE).toBeUndefined();
  });

  it("lists every invalid variable at once", () => {
    const env = baseEnv();
    delete env.DATABASE_URL;
    env.AUTH_SECRET = "x";
    expect(errorOf(env).variables.sort()).toEqual(["AUTH_SECRET", "DATABASE_URL"]);
  });

  it("never includes secret values in the error message", () => {
    const error = errorOf({ ...baseEnv(), AUTH_SECRET: "sekrit-value" });
    expect(error.message).not.toContain("sekrit-value");
  });
});

describe("AI settings", () => {
  it("defaults the provider address and leaves the model unset", () => {
    const cfg = loadConfig(baseEnv());
    expect(cfg.OPENAI_API_URL).toBe("https://api.openai.com/v1");
    expect(cfg.AI_MODEL).toBeUndefined();
  });

  it("reads an override and refuses a non-URL", () => {
    expect(
      loadConfig({ ...baseEnv(), OPENAI_API_URL: "https://ai.example.com/v1", AI_MODEL: "m" }).AI_MODEL,
    ).toBe("m");
    expect(errorOf({ ...baseEnv(), OPENAI_API_URL: "nope" }).variables).toContain("OPENAI_API_URL");
  });
});

describe("provider addresses", () => {
  const production = () => ({
    ...baseEnv(),
    NODE_ENV: "production",
    APP_URL: "https://studio.example.com",
  });

  it("covers every address setting of an outside service", () => {
    const example = readFileSync(path.join(import.meta.dirname, "../../../.env.example"), "utf8");
    const own = ["APP_URL", "WEBHOOK_BASE_URL", "DATABASE_URL", "BLOG_BASE_URL", "SOURCE_CODE_URL"];
    const named = [...example.matchAll(/^([A-Z_]+_URL)=/gm)]
      .map((m) => m[1]!)
      .filter((n) => !own.includes(n));
    expect([...PROVIDER_URLS].sort()).toEqual(named.sort());
  });

  it("uses the real services when nothing is set", () => {
    const config = loadConfig(baseEnv());
    // Empty means GITHUB_WEB_URL followed by the usual path, so it is as real as that one.
    expect(config.GITHUB_TOKEN_URL).toBeUndefined();
    for (const name of PROVIDER_URLS.filter((n) => n !== "GITHUB_TOKEN_URL"))
      expect(config[name], name).toMatch(/^https:\/\/([a-z0-9]+\.)+(com|social|ai)(\/|$)/);
  });

  it.each([...PROVIDER_URLS])("refuses to start in production when %s is on localhost", (name) => {
    const error = errorOf({ ...production(), [name]: "http://localhost:4010/x" });
    expect(error.variables).toEqual([name]);
    expect(error.message).toMatch(new RegExp(`${name}.*this machine`));
  });

  it.each([
    "http://LOCALHOST:4010/x",
    "http://localhost./x",
    "http://api.localhost/x",
    "http://127.0.0.1:4010/x",
    "http://127.1/x",
    "http://0.0.0.0:4010/x",
    "http://[::1]:4010/x",
    "http://[::ffff:127.0.0.1]/x",
    "http://mocks:4010/x",
    "http://host.docker.internal:4010/x",
  ])("counts %s as a local address", (url) => {
    expect(errorOf({ ...production(), X_AUTH_URL: url }).variables).toEqual(["X_AUTH_URL"]);
  });

  it("refuses the mock outside production too, unless the tests ask for it", () => {
    for (const NODE_ENV of ["development", "test"]) {
      const error = errorOf({ ...baseEnv(), NODE_ENV, X_AUTH_URL: "http://localhost:4010/x-auth" });
      expect(error.variables, NODE_ENV).toEqual(["X_AUTH_URL"]);
    }
  });

  it("names every local provider address at once", () => {
    const error = errorOf({
      ...production(),
      X_API_URL: "http://mocks:4010/x",
      GOOGLE_AUTH_URL: "http://localhost:4010/google-auth",
    });
    expect(error.variables.sort()).toEqual(["GOOGLE_AUTH_URL", "X_API_URL"]);
  });

  it("accepts the mock for the automated tests, where Next.js reports production", () => {
    for (const NODE_ENV of ["test", "production"]) {
      const env = { ...baseEnv(), NODE_ENV, MOCK_PROVIDERS: "1", X_AUTH_URL: "http://mocks:4010/x-auth" };
      expect(loadConfig(env).X_AUTH_URL, NODE_ENV).toBe("http://mocks:4010/x-auth");
    }
  });

  it("never accepts the mock switch on a public Studio", () => {
    const error = errorOf({
      ...production(),
      MOCK_PROVIDERS: "1",
      X_AUTH_URL: "http://localhost:4010/x-auth",
    });
    expect(error.variables.sort()).toEqual(["MOCK_PROVIDERS", "X_AUTH_URL"]);
    expect(errorOf({ ...production(), MOCK_PROVIDERS: "1" }).variables).toEqual(["MOCK_PROVIDERS"]);
  });
});
