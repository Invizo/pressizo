import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@studio/core/activity/record";
import { networkSettings } from "./accounts/config";
import { createMemoryCredentialStore } from "./credential-store";
import { clearSetup, getSetupStatus, resolveNetworkSettings, saveSetup, type SetupDeps } from "./setup";
import { CLIENT_SETTINGS } from "./accounts/testing-settings";

const baseCfg = {
  X_API_URL: "https://x.test",
  X_AUTH_URL: "https://x-auth.test",
  LINKEDIN_API_URL: "https://li.test",
  LINKEDIN_AUTH_URL: "https://li-auth.test",
  LINKEDIN_VERSION: "202611",
  BLUESKY_SERVICE_URL: "https://bsky.test",
  BLUESKY_ENABLED: true,
  META_GRAPH_URL: "https://meta.test",
  META_AUTH_URL: "https://meta-auth.test",
  META_GRAPH_VERSION: "v27.0",
  THREADS_API_URL: "https://threads.test",
  THREADS_AUTH_URL: "https://threads-auth.test",
  YOUTUBE_API_URL: "https://yt.test",
  GOOGLE_AUTH_URL: "https://g-auth.test",
  GOOGLE_TOKEN_URL: "https://g.test",
} as const;

const owner = { memberId: "owner-1", email: "owner@example.com", name: "Owner" };
const SECRET = "the-secret-value-for-tests-123";

function make(cfg: Record<string, unknown> = {}) {
  const store = createMemoryCredentialStore();
  const audit: ActivityEvent[] = [];
  const deps: SetupDeps = {
    cfg: { ...baseCfg, ...cfg } as never,
    store,
    audit: async (e) => void audit.push(e),
  };
  return { store, audit, deps };
}

describe("env as override precedence", () => {
  const stored = { x: { clientId: "stored-id", clientSecret: "stored-secret" } };

  it("a complete environment pair wins over a stored pair", () => {
    const s = networkSettings(
      { ...baseCfg, X_CLIENT_ID: "env-id", X_CLIENT_SECRET: "env-secret" } as never,
      stored,
    );
    expect(s.x.clientId).toBe("env-id");
    expect(s.x.source).toBe("environment");
  });

  it("a partial environment pair falls back to the stored pair", () => {
    const s = networkSettings({ ...baseCfg, X_CLIENT_ID: "env-id" } as never, stored);
    expect(s.x.clientId).toBe("stored-id");
    expect(s.x.clientSecret).toBe("stored-secret");
    expect(s.x.source).toBe("stored");
    expect(s.x.missing).toEqual([]);
  });

  it("with neither, the network is not set up and names what is missing", () => {
    const s = networkSettings(baseCfg as never, {});
    expect(s.x.source).toBe("none");
    expect(s.x.missing.length).toBe(2);
  });

  it("Meta stored values make Facebook and Instagram both ready", () => {
    const s = networkSettings(baseCfg as never, { meta: { clientId: "m", clientSecret: "s" } });
    expect(s.facebook.missing).toEqual([]);
    expect(s.instagram.missing).toEqual([]);
    expect(s.threads.missing.length).toBe(2);
  });

  it("LinkedIn: the app's kind comes from the same place as its values, and is a profile unless said otherwise", () => {
    const pair = { LINKEDIN_CLIENT_ID: "env-id", LINKEDIN_CLIENT_SECRET: "env-secret" };
    const saved = { linkedin: { clientId: "a", clientSecret: "b", access: "pages" } };
    const access = (cfg: object, from = {}) =>
      networkSettings({ ...baseCfg, ...cfg } as never, from).linkedin.linkedinAccess;
    expect(access({})).toBe("profile");
    expect(access({ ...pair })).toBe("profile");
    expect(access({ ...pair, LINKEDIN_ACCESS: "pages" })).toBe("pages");
    expect(access({ LINKEDIN_ACCESS: "profile" }, saved)).toBe("pages");
    expect(access({ ...pair, LINKEDIN_ACCESS: "profile" }, saved)).toBe("profile");
    expect(access({}, { linkedin: { clientId: "a", clientSecret: "b" } })).toBe("profile");
  });

  it("Bluesky is not affected", () => {
    expect(networkSettings(baseCfg as never, {}).bluesky.missing).toEqual([]);
  });

  it("resolveNetworkSettings reads the store", async () => {
    const { deps, store } = make();
    await store.set("linkedin", { clientId: "a", clientSecret: "b" }, owner);
    const s = await resolveNetworkSettings(deps.cfg, store);
    expect(s.linkedin.clientId).toBe("a");
    expect(s.x.source).toBe("none");
  });
});

describe("saveSetup", () => {
  it("stores the pair and makes the network ready", async () => {
    const { deps, store } = make();
    const result = await saveSetup(deps, owner, "linkedin", { clientId: " id-1 ", clientSecret: SECRET });
    expect(result.ok).toBe(true);
    expect(await store.get("linkedin")).toEqual({
      clientId: "id-1",
      clientSecret: SECRET,
      access: "profile",
    });
    if (result.ok) {
      expect(result.status.ready).toBe(true);
      expect(result.status.source).toBe("stored");
    }
  });

  it("names the missing secret and saves nothing", async () => {
    const { deps, store, audit } = make();
    const result = await saveSetup(deps, owner, "linkedin", { clientId: "id-1", clientSecret: "  " });
    expect(result).toMatchObject({ ok: false, status: 422, code: "missing_field", field: "clientSecret" });
    if (!result.ok) expect(result.message).toContain("Client secret");
    expect(await store.get("linkedin")).toBeNull();
    expect(audit).toEqual([]);
  });

  it("names the missing id", async () => {
    const { deps } = make();
    const result = await saveSetup(deps, owner, "x", { clientSecret: SECRET });
    expect(result).toMatchObject({ ok: false, code: "missing_field", field: "clientId" });
  });

  it("refuses control characters and absurd length", async () => {
    const { deps } = make();
    expect(await saveSetup(deps, owner, "x", { clientId: "a\nb", clientSecret: SECRET })).toMatchObject({
      ok: false,
      code: "too_long",
    });
    expect(
      await saveSetup(deps, owner, "x", { clientId: "a", clientSecret: "s".repeat(2000) }),
    ).toMatchObject({
      ok: false,
      code: "too_long",
    });
  });

  it("Meta saved once covers both networks, and the Facebook form says so", async () => {
    const { deps } = make();
    const result = await saveSetup(deps, owner, "facebook", { clientId: "meta-1", clientSecret: SECRET });
    expect(result.ok && result.message).toBe("Facebook and Instagram setup saved.");
    expect((await getSetupStatus(deps, "instagram")).ready).toBe(true);
    expect((await getSetupStatus(deps, "threads")).ready).toBe(false);
  });

  it("refuses to change values the environment sets", async () => {
    const { deps } = make({
      X_CLIENT_ID: CLIENT_SETTINGS.X_CLIENT_ID,
      X_CLIENT_SECRET: CLIENT_SETTINGS.X_CLIENT_SECRET,
    });
    const result = await saveSetup(deps, owner, "x", { clientId: "a", clientSecret: "b" });
    expect(result).toMatchObject({ ok: false, status: 409, code: "set_by_server" });
    expect((await getSetupStatus(deps, "x")).lockedByServer).toBe(true);
  });

  it("a partial environment leaves the form editable", async () => {
    const { deps } = make({ X_CLIENT_ID: "only-id" });
    expect((await getSetupStatus(deps, "x")).lockedByServer).toBe(false);
    expect((await saveSetup(deps, owner, "x", { clientId: "a", clientSecret: "b" })).ok).toBe(true);
  });

  it("Bluesky has nothing to save", async () => {
    const { deps } = make();
    expect(await saveSetup(deps, owner, "bluesky", { clientId: "a", clientSecret: "b" })).toMatchObject({
      ok: false,
      code: "no_setup_needed",
    });
  });

  it("answers store failures without detail", async () => {
    const { deps, store } = make();
    store.set = async () => {
      throw new Error("connection to 10.0.0.5 refused");
    };
    const result = await saveSetup(deps, owner, "x", { clientId: "a", clientSecret: "b" });
    expect(result).toMatchObject({ ok: false, status: 500, code: "store_unavailable" });
    if (!result.ok) expect(result.message).not.toContain("10.0.0.5");
  });
});

describe("secrets never leave", () => {
  it("status and audit entries contain no secret value", async () => {
    const { deps, audit } = make();
    const saved = await saveSetup(deps, owner, "linkedin", { clientId: "id-visible", clientSecret: SECRET });
    const status = await getSetupStatus(deps, "linkedin");
    const text = JSON.stringify({ saved, status, audit });
    expect(text).not.toContain(SECRET);
    expect(status).toMatchObject({ clientId: "id-visible", secretSaved: true });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "network.setup_changed",
      targetLabel: "LinkedIn",
      memberId: "owner-1",
    });
  });

  it("replacing the secret is logged as a replacement without values", async () => {
    const { deps, audit } = make();
    await saveSetup(deps, owner, "linkedin", { clientId: "a", clientSecret: "first-secret-value" });
    await saveSetup(deps, owner, "linkedin", { clientId: "a", clientSecret: "second-secret-value" });
    expect(audit[1]!.details).toEqual({ group: "linkedin", replaced: true, access: "profile" });
    expect(JSON.stringify(audit)).not.toMatch(/secret-value/);
  });
});

describe("clearSetup", () => {
  it("removes the values and the network is not set up again", async () => {
    const { deps } = make();
    await saveSetup(deps, owner, "x", { clientId: "a", clientSecret: "b" });
    const result = await clearSetup(deps, owner, "x");
    expect(result.ok).toBe(true);
    expect((await getSetupStatus(deps, "x")).ready).toBe(false);
  });

  it("is logged without values", async () => {
    const { deps, audit } = make();
    await saveSetup(deps, owner, "x", { clientId: "a", clientSecret: "b" });
    await clearSetup(deps, owner, "x");
    expect(audit.at(-1)).toMatchObject({ action: "network.setup_cleared", targetId: "x" });
  });

  it("is refused for values the server sets", async () => {
    const { deps } = make({ X_CLIENT_ID: "i", X_CLIENT_SECRET: "s" });
    expect(await clearSetup(deps, owner, "x")).toMatchObject({ ok: false, code: "set_by_server" });
  });
});

describe("lost key", () => {
  it("treats the group as not set up and says the values are unreadable", async () => {
    const store = createMemoryCredentialStore({ unreadable: ["x"] });
    const deps: SetupDeps = { cfg: baseCfg as never, store, audit: async () => {} };
    const status = await getSetupStatus(deps, "x");
    expect(status).toMatchObject({ ready: false, unreadable: true, source: "none" });
  });
});

describe("what the LinkedIn app can do", () => {
  const pair = { clientId: "id-1", clientSecret: SECRET };

  it("is saved with the values, comes back in the status and decides what Connect asks for", async () => {
    const { deps, store, audit } = make();
    const result = await saveSetup(deps, owner, "linkedin", { ...pair, access: "pages" });
    expect(result).toMatchObject({ ok: true, status: { access: "pages" } });
    expect(await store.get("linkedin")).toEqual({ ...pair, access: "pages" });
    expect((await resolveNetworkSettings(deps.cfg, store)).linkedin.linkedinAccess).toBe("pages");
    expect(audit[0]!.details).toEqual({ group: "linkedin", replaced: false, access: "pages" });
  });

  it("is a profile when nothing was chosen", async () => {
    const { deps } = make();
    expect(await saveSetup(deps, owner, "linkedin", pair)).toMatchObject({ status: { access: "profile" } });
  });

  it("refuses anything that is not one of the choices and saves nothing", async () => {
    const { deps, store } = make();
    expect(await saveSetup(deps, owner, "linkedin", { ...pair, access: "everything" })).toMatchObject({
      ok: false,
      status: 422,
      field: "access",
    });
    expect(await store.get("linkedin")).toBeNull();
  });

  it("does not exist for the other networks", async () => {
    const { deps, store } = make();
    expect(await saveSetup(deps, owner, "x", { ...pair, access: "pages" })).toMatchObject({
      ok: true,
      status: { access: null },
    });
    expect(await store.get("x")).toEqual(pair);
  });
});
