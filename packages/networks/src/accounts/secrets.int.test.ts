import { createSecretBox, SecretDecryptError } from "@studio/core/crypto/secrets";
import {
  activityLog,
  notifications,
  oauthStates,
  pendingConnections,
  socialAccounts,
} from "@studio/core/db/schema";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { getAccountView, listAccounts } from "./accounts";
import { confirmPending, connectBluesky, getPending, handleCallback, startConnect } from "./connect";
import { openCredentials } from "./crypto";
import { disconnectAccount } from "./disconnect";
import { getAccountCredentials, refreshAccount } from "./keepalive";
import { createAccountsFixture, CLIENT_SETTINGS, type AccountsFixture } from "./testing";
import type { NetworkId } from "../media-limits";
import type { Credentials } from "./types";

let fx: AccountsFixture;
beforeAll(async () => {
  fx = await createAccountsFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialAccounts);
});

const NETWORKS: NetworkId[] = ["x", "linkedin", "facebook", "instagram", "threads", "youtube"];

/** What the browser received from the connect steps, kept to search for secrets afterwards. */
const responses: unknown[] = [];

async function connectAll(): Promise<void> {
  for (const network of NETWORKS) {
    const start = await startConnect(fx.deps, network, fx.ownerSession);
    if (!start.ok) throw new Error(start.message);
    responses.push(start);
    const back = await fx.consent(start.url);
    const result = await handleCallback(fx.deps, network, back, fx.ownerSession);
    responses.push(result);
    if (result.kind !== "pending") throw new Error(`${network}: ${JSON.stringify(result)}`);
    const pending = await getPending(fx.deps, result.id, fx.ownerSession);
    responses.push(pending);
    const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      id: result.id,
      externalIds: pending!.targets.map((t) => t.externalId),
      apps: ["gridora"],
      company: false,
    });
    responses.push(done);
  }
  const bsky = await connectBluesky(fx.deps, fx.ownerSession, {
    handle: "studio-mock.bsky.social",
    appPassword: "app-password-plain-text-value",
  });
  responses.push(bsky);
  if (!bsky.ok) throw new Error(bsky.message);
  responses.push(
    await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      id: bsky.id,
      externalIds: ["did:plc:mockuser000000000000001"],
      apps: ["gridora"],
      company: false,
    }),
  );
}

async function everySecret(): Promise<string[]> {
  const found = new Set<string>(Object.values(CLIENT_SETTINGS).filter((v) => v.includes("secret")));
  for (const row of await fx.auth.db.select().from(socialAccounts)) {
    if (!row.credentialsEnc) continue;
    const c: Credentials = openCredentials(fx.deps.box, row.credentialsEnc);
    for (const v of [c.accessToken, c.refreshToken, c.appPassword]) if (v) found.add(v);
  }
  return [...found];
}

describe("tokens are protected", () => {
  it("database dump: no token or app password is readable without the key", async () => {
    await connectAll();
    const secrets = await everySecret();
    expect(secrets.length).toBeGreaterThan(8);
    const dump = JSON.stringify([
      await fx.auth.db.select().from(socialAccounts),
      await fx.auth.db.select().from(oauthStates),
      await fx.auth.db.select().from(pendingConnections),
      await fx.auth.db.select().from(activityLog),
      await fx.auth.db.select().from(notifications),
    ]);
    for (const secret of secrets) expect(dump).not.toContain(secret);
    expect(dump).toContain("v1:");

    // Without the right key the sealed value does not open.
    const [row] = await fx.auth.db.select().from(socialAccounts);
    const wrong = createSecretBox({ current: 1, keys: { 1: randomBytes(32) } });
    expect(() => wrong.decrypt(row!.credentialsEnc!)).toThrow(SecretDecryptError);
  });

  it("serialising every accounts response and log line finds no token", async () => {
    const logs: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi
        .spyOn(console, level)
        .mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(" "))),
    );
    const out = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: unknown) => {
      logs.push(String(chunk));
      return true;
    }) as never);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
      logs.push(String(chunk));
      return true;
    }) as never);
    try {
      responses.length = 0;
      await connectAll();
      const accounts = await listAccounts(fx.deps, null);
      responses.push(accounts, await getAccountView(fx.deps, null, accounts[0]!.id));
      // The two ways to fail with a body that echoes credentials: token refresh and a failed connect.
      const control = mockControl(fx.mockUrl);
      const secrets = await everySecret();
      const [x] = accounts.filter((a) => a.network === "x");
      // A network that echoes this account's own credentials back in an error body.
      const [xRow] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, x!.id));
      const own = openCredentials(fx.deps.box, xRow!.credentialsEnc!);
      const echoed = [own.accessToken, own.refreshToken, CLIENT_SETTINGS.X_CLIENT_SECRET];
      await control.fail({
        service: "x",
        status: 400,
        pathIncludes: "oauth2/token",
        body: { error: "invalid_request", error_description: `bad ${echoed.join(" ")}` },
      });
      await refreshAccount(fx.deps, x!.id, { force: true });
      await control.fail({
        service: "x",
        status: 500,
        pathIncludes: "oauth2/token",
        body: {
          error: "server_error",
          error_description: `Authorization: Bearer ${echoed[0]} ${echoed[1]} ${echoed[2]}`,
        },
      });
      const start = await startConnect(fx.deps, "x", fx.ownerSession);
      if (!start.ok) throw new Error(start.message);
      const failed = await handleCallback(fx.deps, "x", await fx.consent(start.url), fx.ownerSession);
      responses.push(failed);
      expect(failed.kind).toBe("error");
      await disconnectAccount(fx.deps, fx.actor, null, accounts[1]!.id).then((r) => responses.push(r));
      responses.push(fx.auth.mailer.sent);

      const everything = JSON.stringify(responses) + "\n" + logs.join("\n");
      for (const secret of secrets)
        expect(everything, `leaked ${secret.slice(0, 8)}...`).not.toContain(secret);
      expect(everything).not.toMatch(
        /credentialsEnc|credentials_enc|"accessToken"|"refreshToken"|appPassword"/,
      );
      expect(everything).not.toMatch(/authorization:\s*bearer\s+\S{12,}/i);
    } finally {
      for (const s of [...spies, out, err]) s.mockRestore();
    }
  });

  it("an account view only has the fields the Accounts page shows", async () => {
    await connectAll();
    const [view] = await listAccounts(fx.deps, null);
    expect(Object.keys(view!).sort()).toEqual(
      [
        "apps",
        "company",
        "connectedAt",
        "connectedByName",
        "handle",
        "id",
        "kind",
        "manageable",
        "name",
        "network",
        "pictureUrl",
        "queuePaused",
        "slots",
        "status",
        "tokenExpiresAt",
      ].sort(),
    );
  });

  it("adapters get tokens only through getAccountCredentials, decrypted on the server", async () => {
    await connectAll();
    const [x] = (await listAccounts(fx.deps, null)).filter((a) => a.network === "x");
    const { credentials, account } = await getAccountCredentials(fx.deps, x!.id);
    expect(credentials.accessToken).toMatch(/^mock_x_at_/);
    expect("credentialsEnc" in account).toBe(false);
  });
});

afterEach(() => vi.restoreAllMocks());
