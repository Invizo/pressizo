import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { activityLog, connectionCredentials } from "../db/schema";
import { createSecretBox } from "../crypto/secrets";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { createCredentialStore, type CredentialActor } from "./store";

const SECRET = "test-client-secret-value-1";
const box = (key = randomBytes(32)) => createSecretBox({ current: 1, keys: { 1: key } });

describe("credential store", () => {
  let fx: AuthFixture;
  let actor: CredentialActor;
  const key = randomBytes(32);
  beforeAll(async () => {
    fx = await createAuthFixture();
    actor = { memberId: fx.ownerId, email: "owner@example.com", name: "Owner" };
  });
  afterAll(async () => fx.close());
  beforeEach(async () => {
    await fx.db.delete(connectionCredentials);
  });

  it("saves, reads back and clears a group", async () => {
    const store = createCredentialStore({ db: fx.db, box: box(key) });
    expect(await store.get("x")).toEqual({ state: "none" });
    expect(await store.save("x", { clientId: "id-1", clientSecret: SECRET }, actor)).toEqual({ ok: true });
    const got = await store.get("x");
    expect(got).toMatchObject({ state: "set", values: { clientId: "id-1", clientSecret: SECRET } });
    expect(await store.clear("x", actor)).toBe(true);
    expect(await store.clear("x", actor)).toBe(false);
    expect(await store.get("x")).toEqual({ state: "none" });
  });

  it("keeps nothing readable in the table, not even the client id", async () => {
    const store = createCredentialStore({ db: fx.db, box: box(key) });
    await store.save("x", { clientId: "visible-client-id", clientSecret: SECRET }, actor);
    const rows = await fx.db.select().from(connectionCredentials);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(SECRET);
    expect(dump).not.toContain("visible-client-id");
    expect(rows[0]!.valuesEnc).toMatch(/^v1:/);
  });

  it("a wrong key reads as unreadable (not set up), and saving again recovers", async () => {
    await createCredentialStore({ db: fx.db, box: box(key) }).save(
      "linkedin",
      { clientId: "a", clientSecret: SECRET },
      actor,
    );
    const other = createCredentialStore({ db: fx.db, box: box() });
    expect(await other.get("linkedin")).toMatchObject({ state: "unreadable" });
    const status = await other.status("linkedin");
    expect(status).toMatchObject({ state: "unreadable", display: {}, secretsSet: [] });
    expect(await other.save("linkedin", { clientId: "b", clientSecret: "new-secret-2" }, actor)).toEqual({
      ok: true,
    });
    expect(await other.get("linkedin")).toMatchObject({ state: "set" });
  });

  it("status carries the client id and which secrets are set, and never a secret", async () => {
    const store = createCredentialStore({ db: fx.db, box: box(key) });
    await store.save("meta", { clientId: "meta-app-1", clientSecret: SECRET }, actor);
    const status = await store.status("meta");
    expect(status).toMatchObject({
      group: "meta",
      state: "set",
      display: { clientId: "meta-app-1" },
      secretsSet: ["clientSecret"],
    });
    expect(JSON.stringify(status)).not.toContain(SECRET);
  });

  it("refuses a missing required field and names it, saving nothing", async () => {
    const store = createCredentialStore({ db: fx.db, box: box(key) });
    const result = await store.save("x", { clientId: "id-1", clientSecret: "   " }, actor);
    expect(result).toMatchObject({ ok: false, code: "missing_field", field: "clientSecret" });
    expect(await store.get("x")).toEqual({ state: "none" });
    expect(await store.save("x", { clientId: "a", clientSecret: "b", extra: "c" }, actor)).toMatchObject({
      ok: false,
      code: "unknown_field",
    });
  });

  it("keepExisting lets the client id change without typing the secret again", async () => {
    const store = createCredentialStore({ db: fx.db, box: box(key) });
    await store.save("x", { clientId: "id-1", clientSecret: SECRET }, actor);
    expect(
      await store.save("x", { clientId: "id-2", clientSecret: "" }, actor, { keepExisting: true }),
    ).toEqual({
      ok: true,
    });
    expect(await store.get("x")).toMatchObject({ values: { clientId: "id-2", clientSecret: SECRET } });
    expect(await store.save("x", { clientId: "id-3" }, actor)).toMatchObject({ ok: false });
  });

  it("github_app needs the four main values; the manifest's client pair is optional", async () => {
    const store = createCredentialStore({ db: fx.db, box: box(key) });
    const main = { appId: "123", appSlug: "studio-app", privateKey: "pem", webhookSecret: "whs" };
    expect(await store.save("github_app", main, actor)).toEqual({ ok: true });
    expect(await store.save("github_app", { ...main, webhookSecret: "" }, actor)).toMatchObject({
      field: "webhookSecret",
    });
    await store.save("github_app", { ...main, clientId: "Iv1.x", clientSecret: "cs" }, actor);
    const status = await store.status("github_app");
    expect(status.secretsSet.sort()).toEqual(["clientSecret", "privateKey", "webhookSecret"]);
    expect(status.display).toEqual({ appId: "123", appSlug: "studio-app", clientId: "Iv1.x" });
  });

  it("writes an activity entry that names who and which group but holds no value", async () => {
    const store = createCredentialStore({ db: fx.db, box: box(key) });
    await store.save("threads", { clientId: "th-client-id", clientSecret: SECRET }, actor);
    await store.clear("threads", actor);
    const rows = await fx.db.select().from(activityLog);
    const mine = rows.filter((r) => r.targetType === "credentials" && r.targetId === "threads");
    expect(mine.map((r) => r.action).sort()).toEqual(["credentials.cleared", "credentials.saved"]);
    expect(mine[0]).toMatchObject({ targetLabel: "Threads", actorEmail: "owner@example.com" });
    const dump = JSON.stringify(mine);
    expect(dump).not.toContain(SECRET);
    expect(dump).not.toContain("th-client-id");
  });

  it("caches a read briefly and drops it on save and clear", async () => {
    let t = 1_000;
    const a = createCredentialStore({ db: fx.db, box: box(key), now: () => t });
    const b = createCredentialStore({ db: fx.db, box: box(key), now: () => t });
    await a.save("x", { clientId: "one", clientSecret: SECRET }, actor);
    expect(await a.get("x")).toMatchObject({ values: { clientId: "one" } });
    await b.save("x", { clientId: "two", clientSecret: SECRET }, actor);
    expect(await a.get("x")).toMatchObject({ values: { clientId: "one" } });
    t += 6_000;
    expect(await a.get("x")).toMatchObject({ values: { clientId: "two" } });
    await a.clear("x", actor);
    expect(await a.get("x")).toEqual({ state: "none" });
  });

  it("caches for the given time, so the browser tests need not wait five seconds", async () => {
    let t = 1_000;
    const a = createCredentialStore({ db: fx.db, box: box(key), now: () => t, cacheMs: 300 });
    const b = createCredentialStore({ db: fx.db, box: box(key), now: () => t });
    await a.save("x", { clientId: "one", clientSecret: SECRET }, actor);
    expect(await a.get("x")).toMatchObject({ values: { clientId: "one" } });
    await b.save("x", { clientId: "two", clientSecret: SECRET }, actor);
    t += 299;
    expect(await a.get("x")).toMatchObject({ values: { clientId: "one" } });
    t += 1;
    expect(await a.get("x")).toMatchObject({ values: { clientId: "two" } });
  });
});
