import { resetConfigForTests } from "@studio/core/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkSettings } from "./start-check";

const env = {
  NODE_ENV: "production",
  APP_URL: "https://studio.example.com",
  DATABASE_URL: "postgres://studio:studio@db.example.com:5432/studio",
  OWNER_EMAIL: "owner@example.com",
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  AUTH_SECRET: "a".repeat(40),
  WORKSPACE_TIME_ZONE: "Europe/Berlin",
  SMTP_HOST: "smtp.example.com",
  MAIL_FROM: "Pressizo <studio@example.com>",
  S3_ENDPOINT: "https://s3.example.com",
  S3_BUCKET: "studio-media",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
};

describe("checkSettings", () => {
  beforeEach(() => {
    resetConfigForTests();
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetConfigForTests();
  });

  it("lets a server with real provider addresses start", () => {
    const exit = vi.fn();
    checkSettings(exit);
    expect(exit).not.toHaveBeenCalled();
  });

  it("ends the process when a provider address is on localhost", () => {
    vi.stubEnv("X_AUTH_URL", "http://localhost:4010/x-auth");
    const exit = vi.fn();
    checkSettings(exit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});
