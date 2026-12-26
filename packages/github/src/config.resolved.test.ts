import { describe, expect, it } from "vitest";
import { loadConfig } from "@studio/core/config";
import { githubConfigResolved } from "./config";

const cfg = loadConfig({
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
});

describe("githubConfigResolved", () => {
  it("uses stored values when the environment has none, and is null with nothing", async () => {
    const values = { appId: "7", appSlug: "studio-app", privateKey: "pem", webhookSecret: "whs" };
    const withStore = await githubConfigResolved(cfg, {
      get: async () => ({ state: "set", values, updatedAt: new Date() }),
    });
    expect(withStore).toMatchObject({ appId: "7", appSlug: "studio-app", webhookSecret: "whs" });
    expect(await githubConfigResolved(cfg, { get: async () => ({ state: "none" }) })).toBeNull();
  });
});
