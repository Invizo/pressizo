import { describe, expect, it } from "vitest";
import { loadConfig } from "@studio/core/config";
import { networkSettingsResolved } from "./config";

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

describe("networkSettingsResolved", () => {
  it("makes a network connectable from stored values, and Facebook and Instagram share the Meta group", async () => {
    const stored = {
      meta: { clientId: "meta-id", clientSecret: "meta-s" },
    } as Record<string, Record<string, string>>;
    const settings = await networkSettingsResolved(cfg, {
      get: async (g) =>
        stored[g] ? { state: "set", values: stored[g], updatedAt: new Date() } : { state: "none" },
    });
    expect(settings.facebook.missing).toEqual([]);
    expect(settings.instagram.clientId).toBe("meta-id");
    expect(settings.x.missing).toEqual(["X_CLIENT_ID", "X_CLIENT_SECRET"]);
  });
});
