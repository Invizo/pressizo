import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notifications, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { listAccounts } from "./accounts";
import { confirmPending, connectBluesky, handleCallback, startConnect } from "./connect";
import { openCredentials } from "./crypto";
import {
  AccountAccessError,
  checkAllAccounts,
  getAccountCredentials,
  markReconnectNeeded,
  refreshAccount,
  refreshDueAccounts,
} from "./keepalive";
import { createAccountsFixture, type AccountsFixture } from "./testing";
import type { NetworkId } from "../media-limits";

let fx: AccountsFixture;
const DAY = 24 * 3600_000;
beforeAll(async () => {
  fx = await createAccountsFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(notifications);
  fx.auth.mailer.sent.length = 0;
  fx.auth.clock.now = new Date("2027-01-10T09:00:00.000Z");
});

const TARGET: Record<string, string> = {
  x: "1000000001",
  linkedin: "urn:li:organization:5000001",
  threads: "400000000000001",
  youtube: "UCmockchannel0000000001",
  facebook: "200000000000001",
  bluesky: "did:plc:mockuser000000000000001",
};

async function connect(network: NetworkId): Promise<string> {
  if (network === "bluesky") {
    const pending = await connectBluesky(fx.deps, fx.ownerSession, {
      handle: "studio-mock.bsky.social",
      appPassword: "app-password-test-value",
    });
    if (!pending.ok) throw new Error(pending.message);
    const saved = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
      id: pending.id,
      externalIds: [TARGET.bluesky!],
      apps: ["gridora"],
      company: false,
    });
    if (!saved.ok) throw new Error(saved.message);
    return saved.accounts[0]!.id;
  }
  const start = await startConnect(fx.deps, network, fx.ownerSession);
  if (!start.ok) throw new Error(start.message);
  const result = await handleCallback(fx.deps, network, await fx.consent(start.url), fx.ownerSession);
  if (result.kind !== "pending") throw new Error(JSON.stringify(result));
  const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
    id: result.id,
    externalIds: [TARGET[network]!],
    apps: ["gridora"],
    company: false,
  });
  if (!done.ok) throw new Error(done.message);
  return done.accounts[0]!.id;
}

async function stored(id: string) {
  const [row] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
  return {
    row: row!,
    credentials: row!.credentialsEnc ? openCredentials(fx.deps.box, row!.credentialsEnc) : null,
  };
}

/** A queued post with one pending delivery for the account. */
async function queuePost(accountId: string): Promise<string> {
  const [post] = await fx.auth.db
    .insert(socialPosts)
    .values({ mainText: "Queued hello", status: "queued", scheduledAt: new Date("2027-01-11T09:00:00Z") })
    .returning({ id: socialPosts.id });
  await fx.auth.db.insert(socialDeliveries).values({ socialPostId: post!.id, accountId, status: "pending" });
  return post!.id;
}

describe("token expires overnight: refreshed before it runs out", () => {
  it("LinkedIn within one day of expiring is refreshed and stays Connected", async () => {
    const id = await connect("linkedin");
    const before = await stored(id);
    expect(before.credentials!.refreshToken).toBeTruthy();
    // Early on, nothing to do.
    expect(await refreshDueAccounts(fx.deps)).toMatchObject({ refreshed: 0 });
    fx.auth.clock.advance(59.5 * DAY);
    expect(await refreshAccount(fx.deps, id)).toBe("refreshed");
    const after = await stored(id);
    expect(after.row.status).toBe("connected");
    expect(after.credentials!.accessToken).not.toBe(before.credentials!.accessToken);
    expect(after.row.tokenExpiresAt!.getTime()).toBeGreaterThan(fx.auth.clock.now.getTime() + 59 * DAY);
    expect(fx.auth.mailer.sent).toHaveLength(0);
  });

  it.each(["x", "threads", "youtube", "bluesky"] as const)(
    "%s: the job refreshes inside the window",
    async (network) => {
      const id = await connect(network);
      const first = (await stored(id)).credentials!.accessToken;
      fx.auth.clock.advance(network === "threads" ? 54 * DAY : 3600_000 * 1.9);
      const counts = await refreshDueAccounts(fx.deps);
      expect(counts.refreshed).toBeGreaterThanOrEqual(1);
      const { row, credentials } = await stored(id);
      expect(row.status).toBe("connected");
      expect(credentials!.accessToken).not.toBe(first);
      expect(row.tokenExpiresAt!.getTime()).toBeGreaterThan(fx.auth.clock.now.getTime());
    },
  );

  it("getAccountCredentials refreshes on the way out, so adapters never see a stale token", async () => {
    const id = await connect("x");
    const first = (await stored(id)).credentials!.accessToken;
    fx.auth.clock.advance(3600_000 * 1.9);
    const { credentials } = await getAccountCredentials(fx.deps, id);
    expect(credentials.accessToken).not.toBe(first);
  });

  it("a temporary failure leaves the account connected and is retried by the next run", async () => {
    const id = await connect("x");
    fx.auth.clock.advance(3600_000 * 1.9);
    const control = mockControl(fx.mockUrl);
    await control.fail({ service: "x", status: 503, pathIncludes: "oauth2/token" });
    expect(await refreshAccount(fx.deps, id)).toBe("retry_later");
    expect((await stored(id)).row.status).toBe("connected");
    expect(await refreshAccount(fx.deps, id)).toBe("refreshed");
  });
});

describe("access revoked on the network", () => {
  async function revokeAtNetwork(refreshToken: string) {
    const res = await fetch(`${fx.mockUrl}/x/2/oauth2/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken }),
    });
    expect(res.status).toBe(200);
  }

  it("shows Reconnect needed, pauses queued posts, emails and notifies members who manage accounts", async () => {
    const manager = await fx.addSocialManager("manager@example.com", ["gridora"]);
    await fx.addSocialManager("stackly-manager@example.com", ["stackly"]);
    await fx.auth.addMember("viewer@example.com");
    const id = await connect("x");
    const postId = await queuePost(id);
    const { credentials } = await stored(id);
    await revokeAtNetwork(credentials!.refreshToken!);
    fx.auth.clock.advance(3600_000 * 1.9);

    expect(await refreshAccount(fx.deps, id)).toBe("reconnect_needed");

    const { row } = await stored(id);
    expect(row).toMatchObject({ status: "reconnect_needed", queuePaused: true, credentialsEnc: null });
    const [view] = await listAccounts(fx.deps, null);
    expect(view).toMatchObject({ status: "reconnect_needed", queuePaused: true });
    const [delivery] = await fx.auth.db
      .select()
      .from(socialDeliveries)
      .where(eq(socialDeliveries.socialPostId, postId));
    expect(delivery).toMatchObject({ status: "paused", lastError: "Paused: account needs reconnecting" });

    const recipients = fx.auth.mailer.sent.map((m) => m.to).sort();
    expect(recipients).toEqual(["manager@example.com", "owner@example.com"]);
    expect(fx.auth.mailer.sent[0]!.subject).toContain("Reconnect needed");
    expect(fx.auth.mailer.sent[0]!.text).toContain("https://studio.example.com/accounts");
    expect(fx.auth.mailer.sent[0]!.text).not.toMatch(/mock_x_/);
    const notices = await fx.auth.db.select().from(notifications);
    expect(notices.map((n) => n.memberId).sort()).toEqual([fx.auth.ownerId, manager.memberId].sort());

    // Adapters are told, so they pause instead of failing a publish.
    await expect(getAccountCredentials(fx.deps, id)).rejects.toMatchObject({
      constructor: AccountAccessError,
      code: "reconnect_needed",
    });
    // A second report does not email again.
    expect(await markReconnectNeeded(fx.deps, id, "again")).toBe(false);
    expect(fx.auth.mailer.sent).toHaveLength(2);
  });

  it("a token that expired and cannot be renewed also needs reconnecting", async () => {
    const id = await connect("facebook");
    // Page tokens never expire: only the periodic check finds a revoked one.
    const control = mockControl(fx.mockUrl);
    await control.fail({
      service: "meta",
      status: 400,
      pathIncludes: "/me",
      body: {
        error: {
          message: "Error validating access token: The user has not authorized application",
          type: "OAuthException",
          code: 190,
        },
      },
    });
    expect(await checkAllAccounts(fx.deps)).toEqual({ ok: 0, reconnectNeeded: 1 });
    expect((await stored(id)).row.status).toBe("reconnect_needed");
  });

  it("a healthy account passes the check and a network outage is not mistaken for revocation", async () => {
    const id = await connect("facebook");
    expect(await checkAllAccounts(fx.deps)).toEqual({ ok: 1, reconnectNeeded: 0 });
    const control = mockControl(fx.mockUrl);
    await control.fail({ service: "meta", status: 503, pathIncludes: "/me" });
    expect(await checkAllAccounts(fx.deps)).toEqual({ ok: 0, reconnectNeeded: 0 });
    expect((await stored(id)).row.status).toBe("connected");
  });

  it("reconnecting resumes the paused posts", async () => {
    const id = await connect("x");
    const postId = await queuePost(id);
    await markReconnectNeeded(fx.deps, id, "test");
    const again = await connect("x");
    expect(again).toBe(id);
    const [delivery] = await fx.auth.db
      .select()
      .from(socialDeliveries)
      .where(eq(socialDeliveries.socialPostId, postId));
    expect(delivery).toMatchObject({ status: "pending", lastError: null });
    expect((await stored(id)).row).toMatchObject({ status: "connected", queuePaused: false });
  });
});
