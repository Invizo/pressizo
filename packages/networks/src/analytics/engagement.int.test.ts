import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  followerSnapshots,
  metricSnapshots,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import { engagementFor } from "./engagement";

let fx: PublishFixture;
const NOW = new Date("2026-12-14T07:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

beforeAll(async () => {
  fx = await createPublishFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
});

async function published(account: string, text: string, at: Date, readings: Record<string, object | null>) {
  const [p] = await fx.auth.db
    .insert(socialPosts)
    .values({ mainText: text, status: "published", authorName: "Owner", scheduledAt: at })
    .returning({ id: socialPosts.id });
  const [d] = await fx.auth.db
    .insert(socialDeliveries)
    .values({
      socialPostId: p!.id,
      accountId: account,
      status: "published",
      publishedAt: at,
      remoteId: `r-${text}`,
    })
    .returning({ id: socialDeliveries.id });
  for (const [window, metrics] of Object.entries(readings))
    if (metrics)
      await fx.auth.db
        .insert(metricSnapshots)
        .values({ deliveryId: d!.id, window: window as "1h", metrics, takenAt: NOW });
  return d!.id;
}

const run = (days: 7 | 30 | 90 = 7, app: string | null = null, session = fx.ownerGuard) =>
  engagementFor(fx.publish, session, { days, app, now: NOW, zone: "Europe/Berlin" });

describe("social engagement", () => {
  it("lists the top posts by engagement with the metrics each network provided, using the latest reading", async () => {
    const x = await fx.connect("x");
    const b = await fx.connect("bluesky");
    await published(x, "Small one", daysAgo(1), {
      "1h": { values: { like_count: 1, impression_count: 50 } },
    });
    await published(x, "Big one", daysAgo(2), {
      "1h": { values: { like_count: 1 } },
      "24h": { values: { like_count: 30, reply_count: 5, impression_count: 4000 } },
    });
    await published(b, "On Bluesky", daysAgo(3), { "1h": { values: { likeCount: 7, repostCount: 2 } } });
    const out = await run();
    expect(out.topPosts.map((p) => p.textStart)).toEqual(["Big one", "On Bluesky", "Small one"]);
    expect(out.topPosts[0]).toMatchObject({ network: "x", engagement: 35, impressions: 4000, window: "24h" });
    expect(out.topPosts[1]).toMatchObject({ network: "bluesky", impressions: null, engagement: 9 });
    const bluesky = out.byNetwork.find((n) => n.network === "bluesky")!;
    expect(bluesky).toMatchObject({ impressions: null, providesImpressions: false, engagement: 9 });
    expect(out.byNetwork.find((n) => n.network === "x")).toMatchObject({
      impressions: 4050,
      engagement: 36,
      posts: 2,
    });
  });

  it("limits to five and to the period, and counts posts that have no reading yet", async () => {
    const x = await fx.connect("x");
    for (let i = 0; i < 7; i++)
      await published(x, `Post ${i}`, daysAgo(1), { "1h": { values: { like_count: i + 1 } } });
    await published(x, "Too new", daysAgo(0.01), {});
    await published(x, "Too old", daysAgo(20), { "7d": { values: { like_count: 999 } } });
    const out = await run(7);
    expect(out.topPosts).toHaveLength(5);
    expect(out.topPosts[0]!.engagement).toBe(7);
    expect(out.publishedPosts).toBe(8);
    expect(out.postsWithoutReadings).toBe(1);
  });

  it("skips posts a network gave no numbers for, rather than showing zero", async () => {
    const x = await fx.connect("x");
    await published(x, "No numbers", daysAgo(1), { "1h": { values: {}, unavailable: "nope" } });
    const out = await run();
    expect(out.topPosts).toEqual([]);
    expect(out.byNetwork[0]).toMatchObject({
      posts: 1,
      withReadings: 0,
      engagement: null,
      impressions: null,
    });
  });

  it("puts engagement on the day a post went out: zero without posts, no value while a post has no reading", async () => {
    const x = await fx.connect("x");
    await published(x, "Two", daysAgo(3), { "1h": { values: { like_count: 2 } } });
    await published(x, "Five", daysAgo(3), { "24h": { values: { like_count: 5 } } });
    await published(x, "Too new", daysAgo(0.01), {});
    const out = await run();
    expect(out.daily.days).toHaveLength(8);
    expect(out.daily.series).toEqual([{ key: "x", name: "X", values: [0, 0, 0, 0, 7, 0, 0, null] }]);
  });

  it("returns follower series per account and nothing for scoped-out accounts", async () => {
    const x = await fx.connect("x", ["gridora"]);
    await fx.auth.db.insert(followerSnapshots).values([
      { accountId: x, day: "2026-12-12", followers: 100, takenAt: daysAgo(2) },
      { accountId: x, day: "2026-12-13", followers: 104, takenAt: daysAgo(1) },
    ]);
    const out = await run();
    expect(out.followers[0]!.points).toEqual([
      { day: "2026-12-12", followers: 100 },
      { day: "2026-12-13", followers: 104 },
    ]);
    expect(out.growth).toEqual([{ key: "x", name: "X", values: [null, null, null, null, null, 0, 4, null] }]);
    const scoped = await fx.memberWithRole("scoped@example.com", "editor", ["odoosync"]);
    const theirs = await run(7, null, scoped);
    expect(theirs.followers).toEqual([]);
    expect(theirs.growth).toEqual([]);
  });

  it("is empty, with no updated time, on a fresh install", async () => {
    const out = await run();
    expect(out).toMatchObject({
      topPosts: [],
      byNetwork: [],
      followers: [],
      publishedPosts: 0,
      updatedAt: null,
    });
  });
});
