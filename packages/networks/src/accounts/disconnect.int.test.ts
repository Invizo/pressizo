import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  socialAccountApps,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { getAccountView, listAccounts, pausedPostCounts } from "./accounts";
import { confirmPending, handleCallback, startConnect } from "./connect";
import { openCredentials } from "./crypto";
import { disconnectAccount } from "./disconnect";
import { markReconnectNeeded } from "./keepalive";
import { createAccountsFixture, type AccountsFixture } from "./testing";
import type { NetworkId } from "../media-limits";

let fx: AccountsFixture;
beforeAll(async () => {
  fx = await createAccountsFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
});

const TARGET: Record<string, string> = {
  x: "1000000001",
  facebook: "200000000000001",
  youtube: "UCmockchannel0000000001",
};

async function connect(network: NetworkId, apps = ["gridora"], company = false): Promise<string> {
  const start = await startConnect(fx.deps, network, fx.ownerSession);
  if (!start.ok) throw new Error(start.message);
  const result = await handleCallback(fx.deps, network, await fx.consent(start.url), fx.ownerSession);
  if (result.kind !== "pending") throw new Error(JSON.stringify(result));
  const done = await confirmPending(fx.deps, fx.actor, null, fx.ownerSession, {
    id: result.id,
    externalIds: [TARGET[network]!],
    apps,
    company,
  });
  if (!done.ok) throw new Error(done.message);
  return done.accounts[0]!.id;
}

async function post(accountIds: string[], status: "queued" | "published" = "queued", text = "Queued") {
  const [row] = await fx.auth.db
    .insert(socialPosts)
    .values({ mainText: text, status, scheduledAt: new Date("2027-01-11T09:00:00Z") })
    .returning({ id: socialPosts.id });
  for (const accountId of accountIds)
    await fx.auth.db.insert(socialDeliveries).values({
      socialPostId: row!.id,
      accountId,
      status: status === "queued" ? "pending" : "published",
    });
  return row!.id;
}

describe("an account that lost its access", () => {
  it("counts the queued posts that wait for it, and only for that account", async () => {
    const x = await connect("x");
    const facebook = await connect("facebook");
    await post([x, facebook]);
    await post([x]);
    await post([x], "published");
    expect(await pausedPostCounts(fx.deps, [x, facebook])).toEqual(new Map());
    await markReconnectNeeded(fx.deps, x, "revoked");
    expect(await pausedPostCounts(fx.deps, [x, facebook])).toEqual(new Map([[x, 2]]));
    expect(await pausedPostCounts(fx.deps, [])).toEqual(new Map());
  });
});

describe("disconnect", () => {
  it("an account with 3 queued posts: token revoked at the network, tokens deleted, the 3 posts become drafts with a note", async () => {
    const id = await connect("x");
    const other = await connect("youtube");
    const [sealed] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    const credentials = openCredentials(fx.deps.box, sealed!.credentialsEnc!);
    const queued = [await post([id]), await post([id, other]), await post([id])];
    const alreadyOut = await post([id], "published", "Gone out");
    const elsewhere = await post([other]);

    const result = await disconnectAccount(fx.deps, fx.actor, null, id);
    if (!result.ok) throw new Error(result.message);
    expect(result).toMatchObject({ revoke: "revoked", draftedPosts: 3 });

    const posts = await fx.auth.db.select().from(socialPosts);
    for (const postId of queued) {
      expect(posts.find((p) => p.id === postId)).toMatchObject({
        status: "draft",
        note: "The account Studio Mock was disconnected, so this post went back to drafts.",
      });
    }
    expect(posts.find((p) => p.id === alreadyOut)!.status).toBe("published");
    expect(posts.find((p) => p.id === elsewhere)!.status).toBe("queued");
    // The shared post no longer has pending deliveries; the other account's own queue is untouched.
    const deliveries = await fx.auth.db.select().from(socialDeliveries);
    expect(deliveries.filter((d) => d.status === "pending").map((d) => d.socialPostId)).toEqual([elsewhere]);

    const [row] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row).toMatchObject({ status: "disconnected", credentialsEnc: null, tokenExpiresAt: null });
    expect(
      await fx.auth.db.select().from(socialAccountApps).where(eq(socialAccountApps.accountId, id)),
    ).toHaveLength(0);
    expect((await listAccounts(fx.deps, null)).map((a) => a.id)).toEqual([other]);
    expect(await getAccountView(fx.deps, null, id)).toBeNull();

    // The network no longer accepts the old token.
    const me = await fetch(`${fx.mockUrl}/x/2/users/me`, {
      headers: { authorization: `Bearer ${credentials.accessToken}` },
    });
    expect(me.status).toBe(401);

    const [entry] = (
      await fx.auth.db.select().from(activityLog).where(eq(activityLog.action, "account.disconnected"))
    ).slice(-1);
    expect(entry).toMatchObject({
      targetLabel: "Studio Mock",
      details: { revoke: "revoked", draftedPosts: 3 },
    });
  });

  it("a network that cannot revoke from here still disconnects and says what to do", async () => {
    const id = await connect("facebook");
    const result = await disconnectAccount(fx.deps, fx.actor, null, id);
    if (!result.ok) throw new Error(result.message);
    expect(result.revoke).toBe("unsupported");
    expect(result.message).toContain("Remove the app in your Facebook settings");
  });

  it("a network that is down does not block disconnecting; the tokens are still deleted", async () => {
    const id = await connect("x");
    await mockControl(fx.mockUrl).fail({ service: "x", status: 503, pathIncludes: "revoke", times: null });
    const result = await disconnectAccount(fx.deps, fx.actor, null, id);
    if (!result.ok) throw new Error(result.message);
    expect(result.revoke).toBe("failed");
    expect(result.message).toContain("Remove the app in your");
    const [row] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, id));
    expect(row!.credentialsEnc).toBeNull();
  });

  it("a scoped member cannot disconnect an account other apps or the company use, nor one they cannot see", async () => {
    const shared = await connect("x", ["gridora", "stackly"]);
    const company = await connect("youtube", ["gridora"], true);
    const own = await connect("facebook", ["gridora"]);
    const manager = await fx.addSocialManager("gridora-only@example.com", ["gridora"]);
    void manager;
    expect(await disconnectAccount(fx.deps, fx.actor, ["gridora"], shared)).toMatchObject({
      ok: false,
      code: "shared_account",
    });
    expect(await disconnectAccount(fx.deps, fx.actor, ["gridora"], company)).toMatchObject({
      ok: false,
      code: "shared_account",
    });
    expect(await disconnectAccount(fx.deps, fx.actor, ["stackly"], own)).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(await disconnectAccount(fx.deps, fx.actor, ["gridora"], own)).toMatchObject({ ok: true });
  });

  it("reconnecting a disconnected account brings it back as a fresh connection", async () => {
    const id = await connect("x");
    await disconnectAccount(fx.deps, fx.actor, null, id);
    const again = await connect("x", ["stackly"]);
    expect(again).toBe(id);
    expect(await getAccountView(fx.deps, null, id)).toMatchObject({ status: "connected", apps: ["stackly"] });
  });
});
