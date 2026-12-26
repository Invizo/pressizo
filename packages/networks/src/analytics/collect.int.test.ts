import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { followerSnapshots, metricSnapshots, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { eq } from "drizzle-orm";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { deliverOne } from "../publishing/deliver";
import { queueSocialPost, saveSocialPost } from "../publishing/posts";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import { collectMetrics, snapshotFollowers, type StoredMetrics } from "./collect";

let fx: PublishFixture;
let control: ReturnType<typeof mockControl>;
const T0 = new Date("2026-12-14T08:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const H = 3_600_000;

beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await control.reset();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  fx.auth.clock.now = T0;
});

/** Publishes one post to the mock network at T0 and returns the delivery id. */
async function published(account: string, text: string) {
  const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
    mainText: text,
    link: null,
    mediaIds: [],
    variants: {},
    accountIds: [account],
  });
  if (!saved.ok) throw new Error(saved.message);
  const q = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null });
  if (!q.ok) throw new Error(q.message);
  const { socialDeliveries } = await import("@studio/core/db/schema");
  const [d] = await fx.auth.db
    .select()
    .from(socialDeliveries)
    .where(eq(socialDeliveries.socialPostId, saved.id));
  const out = await deliverOne(fx.publish, d!.id);
  expect(out.done).toBe("published");
  return d!.id;
}

const snaps = async (deliveryId: string) =>
  (await fx.auth.db.select().from(metricSnapshots).where(eq(metricSnapshots.deliveryId, deliveryId))).sort(
    (a, b) => a.window.localeCompare(b.window),
  );

describe("metric collection", () => {
  it("takes the 1 hour, 24 hour and 7 day readings when each comes due, once each, with the network's own names", async () => {
    const x = await fx.connect("x");
    const id = await published(x, "Metrics please");
    fx.auth.clock.now = at(30 * 60_000);
    expect((await collectMetrics(fx.deps)).taken).toBe(0);
    fx.auth.clock.now = at(H + 60_000);
    expect((await collectMetrics(fx.deps)).taken).toBe(1);
    expect((await collectMetrics(fx.deps)).taken).toBe(0);
    let rows = await snaps(id);
    expect(rows.map((r) => r.window)).toEqual(["1h"]);
    const values = (rows[0]!.metrics as StoredMetrics).values;
    expect(Object.keys(values)).toEqual(
      expect.arrayContaining(["like_count", "reply_count", "impression_count"]),
    );
    fx.auth.clock.now = at(25 * H);
    await collectMetrics(fx.deps);
    fx.auth.clock.now = at(7 * 24 * H + H);
    await collectMetrics(fx.deps);
    rows = await snaps(id);
    expect(rows.map((r) => r.window).sort()).toEqual(["1h", "24h", "7d"]);
  });

  it("does not store a late reading under the wrong window", async () => {
    const x = await fx.connect("x");
    const id = await published(x, "Worker was down");
    fx.auth.clock.now = at(5 * 24 * H);
    await collectMetrics(fx.deps);
    expect((await snaps(id)).map((r) => r.window)).toEqual([]);
    fx.auth.clock.now = at(25 * H + 5 * 60_000);
    await collectMetrics(fx.deps);
    expect((await snaps(id)).map((r) => r.window)).toEqual(["24h"]);
  });

  it("stores only what a network provides: Bluesky has no impressions", async () => {
    const b = await fx.connect("bluesky");
    const id = await published(b, "Hello Bluesky");
    fx.auth.clock.now = at(H + 1000);
    await collectMetrics(fx.deps);
    const values = ((await snaps(id))[0]!.metrics as StoredMetrics).values;
    expect(Object.keys(values).sort()).toEqual(["likeCount", "quoteCount", "replyCount", "repostCount"]);
    expect(values).not.toHaveProperty("impression_count");
  });

  it("keeps the unavailable flag when the network gives no numbers for a post", async () => {
    const f = await fx.connect("facebook");
    const id = await published(f, "No insights for this one");
    await control.fail({
      service: "meta",
      status: 400,
      times: 50,
      pathIncludes: "insights",
      body: { error: { message: "no" } },
    });
    fx.auth.clock.now = at(H + 1000);
    const result = await collectMetrics(fx.deps);
    expect(result.unavailable).toBe(1);
    const stored = (await snaps(id))[0]!.metrics as StoredMetrics;
    expect(stored.values).toEqual({});
    expect(stored.unavailable).toMatch(/does not provide/);
  });

  it("skips an account that needs reconnecting and carries on with the others", async () => {
    const x = await fx.connect("x");
    const b = await fx.connect("bluesky");
    await published(x, "On X");
    const bid = await published(b, "On Bluesky");
    await fx.auth.db
      .update(socialAccounts)
      .set({ status: "reconnect_needed" })
      .where(eq(socialAccounts.id, x));
    fx.auth.clock.now = at(H + 1000);
    const result = await collectMetrics(fx.deps);
    expect(result.taken).toBe(1);
    expect((await snaps(bid)).length).toBe(1);
  });
});

describe("daily follower snapshots", () => {
  it("stores one count per account and day, and a second run the same day adds nothing", async () => {
    const x = await fx.connect("x");
    const b = await fx.connect("bluesky");
    const first = await snapshotFollowers(fx.deps, { zone: "Europe/Berlin" });
    expect(first.stored).toBe(2);
    expect((await snapshotFollowers(fx.deps, { zone: "Europe/Berlin" })).stored).toBe(0);
    const rows = await fx.auth.db.select().from(followerSnapshots);
    expect(rows.map((r) => r.accountId).sort()).toEqual([x, b].sort());
    expect(rows.every((r) => r.day === "2026-12-14" && r.followers > 0)).toBe(true);
    fx.auth.clock.now = at(24 * H);
    expect((await snapshotFollowers(fx.deps, { zone: "Europe/Berlin" })).stored).toBe(2);
  });

  it("stores nothing for a network that gives no count", async () => {
    await fx.connect("youtube");
    await control
      .fail({ service: "youtube", status: 403, body: { error: { message: "no" } } })
      .catch(() => {});
    const out = await snapshotFollowers(fx.deps, { zone: "Europe/Berlin" });
    expect(out.stored + out.notProvided + out.skippedAccounts).toBe(1);
    expect(out.stored).toBe(0);
  });
});
