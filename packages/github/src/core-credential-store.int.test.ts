import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSecretBox } from "@studio/core/crypto/secrets";
import { createCredentialStore } from "@studio/core/credentials/store";
import { connectionCredentials } from "@studio/core/db/schema";
import { createAuthFixture, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { githubCredentialStore } from "./core-credential-store";

let fx: AuthFixture;
beforeAll(async () => {
  fx = await createAuthFixture();
});
afterAll(() => fx.close());

const boxWith = (key: Buffer) => createSecretBox({ current: 1, keys: { 1: key } });
const values = {
  appId: "1",
  slug: "pressizo",
  privateKey: "TOP-SECRET-VALUE",
  webhookSecret: "hook-secret-value",
  webhookActive: "true",
};

describe("GitHub credential store over the shared store", () => {
  const key = randomBytes(32);
  it("round trips values with the slug name mapped, and a table read shows no plain text", async () => {
    const store = githubCredentialStore(createCredentialStore({ db: fx.db, box: boxWith(key) }));
    await store.save("github_app", values, { memberId: fx.ownerId });
    const read = await store.get("github_app");
    expect(read.ok && read.values).toEqual(values);
    expect(JSON.stringify(await fx.db.select().from(connectionCredentials))).not.toContain(
      "TOP-SECRET-VALUE",
    );
    expect(await store.status("github_app")).toMatchObject({ set: true, unreadable: false });
  });

  it("reads as unreadable under a different key, and as none when cleared", async () => {
    const other = githubCredentialStore(createCredentialStore({ db: fx.db, box: boxWith(randomBytes(32)) }));
    expect(await other.get("github_app")).toEqual({ ok: false, reason: "unreadable" });
    expect(await other.status("github_app")).toMatchObject({ set: false, unreadable: true });
    await other.clear("github_app", { memberId: null });
    expect(await other.get("github_app")).toEqual({ ok: false, reason: "none" });
  });

  it("throws when a required field is missing instead of storing half an App", async () => {
    const store = githubCredentialStore(createCredentialStore({ db: fx.db, box: boxWith(key) }));
    await expect(store.save("github_app", { appId: "1" }, { memberId: null })).rejects.toThrow(
      /missing_field/,
    );
  });
});
