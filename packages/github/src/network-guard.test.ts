import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createGithubApi } from "./api";

// specs/github-sync "Tests never write to the real site": the test setup guard stops any request to GitHub.
describe("the test network guard", () => {
  it("blocks fetch to github.com and api.github.com", async () => {
    await expect(fetch("https://github.com/example-org/example-store")).rejects.toThrow(
      /blocked|guard|real network/i,
    );
    await expect(fetch("https://api.github.com/repos/example-org/example-store")).rejects.toThrow(
      /blocked|guard|real network/i,
    );
  });

  it("blocks the Studio's own GitHub client when it is pointed at the real API", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const api = createGithubApi(
      {
        apiUrl: "https://api.github.com",
        webUrl: "https://github.com",
        appId: "1",
        appSlug: "x",
        privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
        webhookSecret: "test-only-webhook-secret",
        clientId: null,
        clientSecret: null,
        tokenUrl: "https://github.com/login/oauth/access_token",
      },
      "1001",
    );
    await expect(api.listRepositories()).rejects.toThrow(/blocked|guard|real network/i);
  });
});
