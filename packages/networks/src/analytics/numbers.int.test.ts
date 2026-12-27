import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  apps,
  posts,
  postSites,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import { publishingNumbers } from "./numbers";

let fx: PublishFixture;
// The activity log is append-only, so each test runs "later" than the one before and never sees its entries.
let NOW = new Date("2026-12-14T07:00:00.000Z");
let testNo = 0;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const daysAhead = (n: number) => daysAgo(-n);

beforeAll(async () => {
  fx = await createPublishFixture();
  await fx.auth.db.insert(apps).values({ slug: "odoosync", name: "OdooSync" }).onConflictDoNothing();
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true, socialEnabled: true });
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(posts);
  await fx.auth.db.delete(socialAccounts);
  NOW = new Date(new Date("2026-12-14T07:00:00.000Z").getTime() + testNo++ * 400 * 86_400_000);
  fx.auth.clock.now = NOW;
});

type D = "published" | "failed" | "pending" | "missed";
/** One social post with one delivery on an account. */
async function delivery(
  account: string,
  status: D,
  when: { publishedAt?: Date; scheduledAt?: Date; updatedAt?: Date },
) {
  const post = await fx.auth.db
    .insert(socialPosts)
    .values({
      mainText: "seeded",
      status: status === "published" ? "published" : status === "pending" ? "queued" : "failed",
      scheduledAt: when.scheduledAt ?? when.publishedAt ?? null,
      authorName: "Owner",
    })
    .returning({ id: socialPosts.id });
  await fx.auth.db.insert(socialDeliveries).values({
    socialPostId: post[0]!.id,
    accountId: account,
    status,
    publishedAt: when.publishedAt ?? null,
    updatedAt: when.updatedAt ?? when.publishedAt ?? NOW,
  });
}

async function visible(app: string, at: Date, targetId = "00000000-0000-4000-8000-000000000001") {
  await fx.auth.db.insert(activityLog).values({
    at,
    action: "post.made_visible",
    targetType: "post",
    targetId,
    appSlug: app,
    actorEmail: "owner@example.com",
  });
}

const run = (opts: { days: 7 | 30 | 90; app: string | null; zone?: string }, session = fx.ownerGuard) =>
  publishingNumbers(fx.publish, session, { now: NOW, ...opts });

describe("publishing numbers", () => {
  it("counts only Gridora items in the last 30 days and compares with the 30 days before", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const li = await fx.connect("linkedin", ["gridora"]);
    const other = await fx.connect("threads", ["odoosync"]);
    await delivery(x, "published", { publishedAt: daysAgo(2) });
    await delivery(x, "published", { publishedAt: daysAgo(10) });
    await delivery(li, "published", { publishedAt: daysAgo(12) });
    await delivery(x, "published", { publishedAt: daysAgo(40) }); // previous period
    await delivery(li, "failed", { updatedAt: daysAgo(3) });
    await delivery(other, "published", { publishedAt: daysAgo(2) }); // other app
    await delivery(x, "pending", { scheduledAt: daysAhead(5) });
    await visible("gridora", daysAgo(4));
    await visible("gridora", daysAgo(45));
    await visible("odoosync", daysAgo(4));
    const n = await run({ days: 30, app: "gridora" });
    expect(n.current).toEqual({ blogVisible: 1, socialPublished: 3, failed: 1, scheduled: 1 });
    expect(n.previous).toMatchObject({ blogVisible: 1, socialPublished: 1, failed: 0 });
    expect(n.byNetwork.find((r) => r.channel === "x")!.current).toMatchObject({ published: 2, scheduled: 1 });
    expect(n.byNetwork.find((r) => r.channel === "linkedin")!.current).toMatchObject({
      published: 1,
      failed: 1,
    });
    expect(n.byNetwork.find((r) => r.channel === "blog")!.current).toMatchObject({ published: 1 });
    expect(n.hasData).toBe(true);
  });

  it("counts a blog post for each of its websites, and once in the totals", async () => {
    const [post] = await fx.auth.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "both",
        title: "Both",
        date: "2027-01-01",
        status: "scheduled",
        scheduledAt: daysAhead(3),
      })
      .returning({ id: posts.id });
    await fx.auth.db
      .insert(postSites)
      .values({ postId: post!.id, appSlug: "odoosync", slug: "both", date: "2027-01-01" });
    await visible("gridora", daysAgo(4), post!.id);
    const one = { blogVisible: 1, scheduled: 1 };
    expect((await run({ days: 30, app: "odoosync" })).current).toMatchObject(one);
    const all = await run({ days: 30, app: null });
    expect(all.current).toMatchObject(one);
    expect(all.byApp.map((a) => a.app)).toEqual(["gridora", "odoosync"]);
  });

  it("without an app filter shows each app", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const o = await fx.connect("threads", ["odoosync"]);
    await delivery(x, "published", { publishedAt: daysAgo(2) });
    await delivery(o, "published", { publishedAt: daysAgo(2) });
    await delivery(o, "published", { publishedAt: daysAgo(3) });
    const n = await run({ days: 7, app: null });
    expect(n.current.socialPublished).toBe(3);
    expect(Object.fromEntries(n.byApp.map((a) => [a.app, a.current.socialPublished]))).toMatchObject({
      gridora: 1,
      odoosync: 2,
    });
  });

  it("counts the published posts of each day per channel, and the days add up to the totals", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const other = await fx.connect("threads", ["odoosync"]);
    await delivery(x, "published", { publishedAt: daysAgo(2) });
    await delivery(x, "published", { publishedAt: daysAgo(2) });
    await delivery(x, "published", { publishedAt: daysAgo(9) }); // before the period
    await delivery(x, "failed", { updatedAt: daysAgo(1) });
    await delivery(other, "published", { publishedAt: daysAgo(2) }); // other app
    await visible("gridora", daysAgo(4));
    const n = await run({ days: 7, app: "gridora", zone: "Europe/Berlin" });
    expect(n.daily.days).toHaveLength(8);
    expect(n.daily.series).toEqual([
      { key: "blog", name: "Blog", values: [0, 0, 0, 1, 0, 0, 0, 0] },
      { key: "x", name: "X", values: [0, 0, 0, 0, 0, 2, 0, 0] },
    ]);
  });

  it("7 days leaves out older items, 90 days includes them", async () => {
    const x = await fx.connect("x", ["gridora"]);
    await delivery(x, "published", { publishedAt: daysAgo(20) });
    expect((await run({ days: 7, app: null })).current.socialPublished).toBe(0);
    expect((await run({ days: 30, app: null })).current.socialPublished).toBe(1);
    expect((await run({ days: 90, app: null })).current.socialPublished).toBe(1);
  });

  it("limits a scoped member to their apps", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const o = await fx.connect("threads", ["odoosync"]);
    await delivery(x, "published", { publishedAt: daysAgo(2) });
    await delivery(o, "published", { publishedAt: daysAgo(2) });
    await visible("gridora", daysAgo(2));
    const scoped = await fx.memberWithRole("scoped@example.com", "editor", ["odoosync"]);
    const n = await run({ days: 30, app: null }, scoped);
    expect(n.current).toMatchObject({ socialPublished: 1, blogVisible: 0 });
    expect(n.byApp.map((a) => a.app)).toEqual(["odoosync"]);
    const asked = await run({ days: 30, app: "gridora" }, scoped);
    expect(asked.current.socialPublished).toBe(0);
  });

  it("reports no data on a fresh install", async () => {
    const n = await run({ days: 30, app: null });
    expect(n.hasData).toBe(false);
    expect(n.current).toEqual({ blogVisible: 0, socialPublished: 0, failed: 0, scheduled: 0 });
    expect(n.byNetwork).toEqual([]);
  });

  it("refuses a member without view analytics", async () => {
    const custom = await fx.memberWithRole("writer@example.com", "writer");
    await expect(run({ days: 30, app: null }, custom)).rejects.toThrow(/analytics/i);
  });
});
