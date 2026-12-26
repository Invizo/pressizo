import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { socialAccounts } from "@studio/core/db/schema";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { listAccounts } from "./accounts/accounts";
import { confirmPending, handleCallback, startConnect } from "./accounts/connect";
import { getAccountCredentials, refreshAccount } from "./accounts/keepalive";
import { CLIENT_SETTINGS } from "./accounts/testing-settings";
import { createAccountsFixture, type AccountsFixture } from "./accounts/testing";
import type { AccountDeps } from "./accounts/types";
import { createMemoryCredentialStore } from "./credential-store";
import type { NetworkId } from "./media-limits";
import { resolveNetworkSettings } from "./setup";

let fx: AccountsFixture;
const store = createMemoryCredentialStore();
const owner = { memberId: "" };

beforeAll(async () => {
  fx = await createAccountsFixture({ configured: false });
  owner.memberId = fx.auth.ownerId;
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialAccounts);
  await store.delete("x", owner);
  await store.delete("meta", owner);
});

const TARGET: Record<string, string> = { x: "1000000001", facebook: "200000000000001" };

/** Deps as the app builds them: environment first, then what an Owner saved. */
async function depsNow(): Promise<AccountDeps> {
  return { ...fx.deps, settings: await resolveNetworkSettings(fx.cfg, store) };
}

async function connect(deps: AccountDeps, network: NetworkId): Promise<string> {
  const start = await startConnect(deps, network, fx.ownerSession);
  if (!start.ok) throw new Error(start.message);
  const result = await handleCallback(deps, network, await fx.consent(start.url), fx.ownerSession);
  if (result.kind !== "pending") throw new Error(JSON.stringify(result));
  const done = await confirmPending(deps, fx.actor, null, fx.ownerSession, {
    id: result.id,
    externalIds: [TARGET[network]!],
    apps: ["gridora"],
    company: false,
  });
  if (!done.ok) throw new Error(done.message);
  return done.accounts[0]!.id;
}

describe("connect after in-page setup, against the mock networks", () => {
  it("is refused before setup and works after, with no environment values", async () => {
    const before = await startConnect(await depsNow(), "x", fx.ownerSession);
    expect(before).toMatchObject({ ok: false, status: 409 });

    await store.set(
      "x",
      { clientId: CLIENT_SETTINGS.X_CLIENT_ID, clientSecret: CLIENT_SETTINGS.X_CLIENT_SECRET },
      owner,
    );
    const deps = await depsNow();
    expect(deps.settings.x.source).toBe("stored");
    const id = await connect(deps, "x");
    const accounts = await listAccounts(deps, null);
    expect(accounts.find((a) => a.id === id)).toMatchObject({ network: "x", status: "connected" });
  });

  it("Meta saved once connects Facebook", async () => {
    await store.set(
      "meta",
      { clientId: CLIENT_SETTINGS.META_APP_ID, clientSecret: CLIENT_SETTINGS.META_APP_SECRET },
      owner,
    );
    const deps = await depsNow();
    expect(deps.settings.facebook.missing).toEqual([]);
    expect(deps.settings.instagram.missing).toEqual([]);
    const id = await connect(deps, "facebook");
    expect((await listAccounts(deps, null)).find((a) => a.id === id)?.status).toBe("connected");
  });
});

describe("clearing a setup with a connected account", () => {
  it("an X account shows Reconnect needed once its token needs refreshing; a Facebook Page token keeps working", async () => {
    await store.set(
      "x",
      { clientId: CLIENT_SETTINGS.X_CLIENT_ID, clientSecret: CLIENT_SETTINGS.X_CLIENT_SECRET },
      owner,
    );
    await store.set(
      "meta",
      { clientId: CLIENT_SETTINGS.META_APP_ID, clientSecret: CLIENT_SETTINGS.META_APP_SECRET },
      owner,
    );
    const withSetup = await depsNow();
    const xId = await connect(withSetup, "x");
    const fbId = await connect(withSetup, "facebook");

    await store.delete("x", owner);
    await store.delete("meta", owner);
    const cleared = await depsNow();
    expect(cleared.settings.x.source).toBe("none");

    // Listed, and not yet marked: nothing needed a refresh.
    const listed = await listAccounts(cleared, null);
    expect(listed.map((a) => a.id).sort()).toEqual([xId, fbId].sort());
    expect(listed.every((a) => a.status === "connected")).toBe(true);

    // The X token needs refreshing: without the client values that cannot happen.
    expect(await refreshAccount(cleared, xId, { force: true })).toBe("reconnect_needed");
    const [x] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, xId));
    expect(x!.status).toBe("reconnect_needed");

    // The Page token does not expire and needs no app values to post.
    const fb = await getAccountCredentials(cleared, fbId);
    expect(fb.credentials.accessToken).toBeTruthy();
  });
});
