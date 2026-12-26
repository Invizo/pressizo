import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSecretBox } from "@studio/core/crypto/secrets";
import { createCredentialStore } from "@studio/core/credentials/store";
import { connectionCredentials } from "@studio/core/db/schema";
import { createAuthFixture, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { wireCredentialStore } from "./credential-wiring";

let fx: AuthFixture;
beforeAll(async () => {
  fx = await createAuthFixture();
});
afterAll(() => fx.close());

const boxWith = (key: Buffer) => createSecretBox({ current: 1, keys: { 1: key } });

describe("network setup store over the shared store", () => {
  const key = randomBytes(32);
  it("saves, reads back, shows only the id in status, and keeps the secret out of the table", async () => {
    const store = wireCredentialStore(createCredentialStore({ db: fx.db, box: boxWith(key) }));
    await store.set("x", { clientId: "id-1", clientSecret: "TOP-SECRET-VALUE" }, { memberId: fx.ownerId });
    expect(await store.get("x")).toEqual({ clientId: "id-1", clientSecret: "TOP-SECRET-VALUE" });
    const status = await store.status("x");
    expect(status).toMatchObject({ set: true, clientId: "id-1", unreadable: false });
    expect(JSON.stringify(status)).not.toContain("TOP-SECRET-VALUE");
    expect(JSON.stringify(await fx.db.select().from(connectionCredentials))).not.toContain(
      "TOP-SECRET-VALUE",
    );
  });

  it("reads as unreadable under another key, and as nothing after delete", async () => {
    const other = wireCredentialStore(createCredentialStore({ db: fx.db, box: boxWith(randomBytes(32)) }));
    expect(await other.get("x")).toBeNull();
    expect(await other.status("x")).toMatchObject({ set: false, clientId: null, unreadable: true });
    await other.delete("x", { memberId: null });
    expect(await other.status("x")).toMatchObject({ set: false, unreadable: false });
  });

  it("keeps what the LinkedIn app can do, sealed with the values and readable in the status", async () => {
    const store = wireCredentialStore(createCredentialStore({ db: fx.db, box: boxWith(key) }));
    const values = { clientId: "li", clientSecret: "s", access: "pages" };
    await store.set("linkedin", values, { memberId: fx.ownerId });
    expect(await store.get("linkedin")).toEqual(values);
    expect(await store.status("linkedin")).toMatchObject({ set: true, clientId: "li", access: "pages" });
    expect((await store.status("x")).access).toBeNull();
    await store.delete("linkedin", { memberId: null });
  });

  it("keeps the groups apart", async () => {
    const store = wireCredentialStore(createCredentialStore({ db: fx.db, box: boxWith(key) }));
    await store.set("meta", { clientId: "m", clientSecret: "s" }, { memberId: null });
    expect((await store.status("linkedin")).set).toBe(false);
    expect(await store.get("meta")).toEqual({ clientId: "m", clientSecret: "s" });
  });
});
