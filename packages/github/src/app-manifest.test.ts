import { describe, expect, it } from "vitest";
import { isPublicHttps } from "@studio/core/net/public-address";
import { buildManifest, orgLogin, webhookBase } from "./app-manifest";
import { signCreateState, verifyCreateState, CREATE_STATE_TTL_MS } from "./app-state";

const web = "https://github.com";

describe("buildManifest", () => {
  const m = buildManifest({ appUrl: "https://studio.example.com", webUrl: web });

  it("asks only for Contents write and the push event", () => {
    expect(m.manifest.default_permissions).toEqual({ contents: "write" });
    expect(m.manifest.default_events).toEqual(["push"]);
  });

  it("makes the App installable on any account, personal or organization", () => {
    expect(m.manifest.public).toBe(true);
  });

  it("builds every address from the Studio's address", () => {
    expect(m.manifest.url).toBe("https://studio.example.com");
    expect(m.manifest.hook_attributes?.url).toBe("https://studio.example.com/api/github/webhook");
    expect(m.manifest.redirect_url).toBe("https://studio.example.com/api/github/app/callback");
    expect(m.manifest.setup_url).toBe("https://studio.example.com/api/github/callback");
    expect(m.manifest.callback_urls).toEqual(["https://studio.example.com/api/github/callback"]);
  });

  it("turns the webhook on for a public https address", () => {
    expect(m.manifest.hook_attributes?.active).toBe(true);
    expect(m.webhookActive).toBe(true);
  });

  it("goes to the signed-in person's own page when no organization owns the App", () => {
    expect(m.action).toBe("https://github.com/settings/apps/new");
  });

  it("goes to the organization's page when an organization owns the App, and stays installable everywhere", () => {
    const t = buildManifest({ appUrl: "https://studio.example.com", webUrl: web, org: "example-org" });
    expect(t.action).toBe("https://github.com/organizations/example-org/settings/apps/new");
    expect(t.manifest.public).toBe(true);
  });

  it("never builds an address from a name GitHub does not allow", () => {
    for (const org of ["", "../settings", "a b", "a/b", "-a", "x".repeat(40)])
      expect(() => buildManifest({ appUrl: "https://studio.example.com", webUrl: web, org })).toThrow();
  });

  it("comes back to the Studio also when the repositories of an installed App change", () => {
    expect(m.manifest.setup_on_update).toBe(true);
  });

  it("suggests a name that is free on GitHub and within its 34 characters", () => {
    const names = Array.from(
      { length: 20 },
      () => buildManifest({ appUrl: "https://studio.example.com", webUrl: web }).manifest.name,
    );
    for (const name of names) {
      expect(name).toMatch(/^Pressizo [0-9a-f]{4}$/);
      expect(name.length).toBeLessThanOrEqual(34);
    }
    expect(new Set(names).size).toBeGreaterThan(1);
  });

  it("drops a trailing slash on the address", () => {
    const t = buildManifest({ appUrl: "https://studio.example.com/", webUrl: web + "/" });
    expect(t.manifest.redirect_url).toBe("https://studio.example.com/api/github/app/callback");
    expect(t.action).toBe("https://github.com/settings/apps/new");
  });
});

describe("orgLogin", () => {
  it.each([
    ["example-org", "example-org"],
    ["  Example-Org ", "Example-Org"],
    ["@example-org", "example-org"],
    ["github.com/example-org", "example-org"],
    ["https://github.com/example-org/", "example-org"],
    ["https://www.github.com/example-org?tab=repositories", "example-org"],
    ["https://github.com/orgs/example-org/repositories", "example-org"],
    ["https://github.com/organizations/example-org/settings/apps", "example-org"],
    ["example-org/blog", "example-org"],
  ])("reads the organization's name from %j", (typed, login) => {
    expect(orgLogin(typed)).toBe(login);
  });

  it.each([
    "",
    "   ",
    "Example Org",
    "example_org",
    "-example",
    "../settings",
    "https://github.com/",
    "x".repeat(40),
  ])("refuses %j", (typed) => {
    expect(orgLogin(typed)).toBeNull();
  });
});

describe("webhook on localhost", () => {
  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
    "http://studio.localhost:3000",
    "http://192.168.1.20:3000",
    "http://10.0.0.5",
    "https://localhost",
    "http://studio.example.com",
  ])("sends no webhook for %s, because GitHub refuses an address it cannot reach", (appUrl) => {
    const t = buildManifest({ appUrl, webUrl: web });
    expect(t.webhookActive).toBe(false);
    expect(t.manifest).not.toHaveProperty("hook_attributes");
    expect(t.manifest).not.toHaveProperty("default_events");
    expect(t.manifest.redirect_url).toBe(`${appUrl}/api/github/app/callback`);
  });

  it("uses the public webhook address when one is set, and keeps the browser on the Studio's own address", () => {
    const t = buildManifest({
      appUrl: "http://localhost:3010",
      webhookBaseUrl: "https://tunnel.example.com/",
      webUrl: web,
    });
    expect(t.webhookActive).toBe(true);
    expect(t.manifest.hook_attributes).toEqual({
      url: "https://tunnel.example.com/api/github/webhook",
      active: true,
    });
    expect(t.manifest.default_events).toEqual(["push"]);
    expect(t.manifest.url).toBe("http://localhost:3010");
    expect(t.manifest.redirect_url).toBe("http://localhost:3010/api/github/app/callback");
    expect(t.manifest.setup_url).toBe("http://localhost:3010/api/github/callback");
  });

  it("ignores a webhook address GitHub cannot reach", () => {
    expect(
      webhookBase({ appUrl: "http://localhost:3010", webhookBaseUrl: "http://localhost:4000" }),
    ).toBeNull();
    expect(
      webhookBase({ appUrl: "https://studio.example.com", webhookBaseUrl: "http://localhost:4000" }),
    ).toBe("https://studio.example.com");
  });

  it("is active only for https on a public name", () => {
    expect(isPublicHttps("https://studio.example.com")).toBe(true);
    expect(isPublicHttps("https://203.0.113.9")).toBe(true);
    expect(isPublicHttps("not a url")).toBe(false);
  });
});

describe("create state", () => {
  const secret = "test-secret";
  const now = new Date("2026-01-01T10:00:00Z");

  it("accepts the member who started it, within the hour", () => {
    const s = signCreateState(secret, "m1", now);
    expect(verifyCreateState(secret, "m1", s, new Date(now.getTime() + CREATE_STATE_TTL_MS - 1000))).toBe(
      true,
    );
  });

  it("refuses a missing, expired, foreign, tampered or malformed state", () => {
    const s = signCreateState(secret, "m1", now);
    expect(verifyCreateState(secret, "m1", null, now)).toBe(false);
    expect(verifyCreateState(secret, "m1", "", now)).toBe(false);
    expect(verifyCreateState(secret, "m1", s, new Date(now.getTime() + CREATE_STATE_TTL_MS + 1000))).toBe(
      false,
    );
    expect(verifyCreateState(secret, "m2", s, now)).toBe(false);
    expect(verifyCreateState("other", "m1", s, now)).toBe(false);
    expect(verifyCreateState(secret, "m1", s.slice(0, -2) + "xx", now)).toBe(false);
    expect(verifyCreateState(secret, "m1", "a.b", now)).toBe(false);
  });

  it("is not the install state", async () => {
    const { signInstallState } = await import("./install-state");
    expect(verifyCreateState(secret, "m1", signInstallState(secret, "m1", now), now)).toBe(false);
  });

  it("differs on every call", () => {
    expect(signCreateState(secret, "m1", now)).not.toBe(signCreateState(secret, "m1", now));
  });
});
