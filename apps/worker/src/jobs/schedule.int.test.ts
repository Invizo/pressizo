import type { PgBoss } from "pg-boss";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { socialAccounts, socialPosts } from "@studio/core/db/schema";
import { deliverOne } from "@studio/networks/publishing/deliver";
import { queueSocialPost, saveSocialPost } from "@studio/networks/publishing/posts";
import {
  createPublishFixture,
  deliveryById,
  firstDelivery,
  postById,
  type PublishFixture,
} from "@studio/networks/publishing/testing";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createBoss, registerJobs, startPolling } from "./index";
import { socialPublishJobs } from "./social-publish";

let fx: PublishFixture;
let boss: PgBoss;
let control: ReturnType<typeof mockControl>;
let stopPolling: (() => void) | null = null;

beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
  boss = createBoss(fx.auth.temp.url);
  await boss.start();
});
afterAll(async () => {
  stopPolling?.();
  await boss.stop({ graceful: false, timeout: 5000 });
  await fx.close();
});
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
});
afterEach(() => {
  stopPolling?.();
  stopPolling = null;
});

async function until<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The fixture clock follows real time here, because the worker under test runs in real time. */
function fakeClock(at: Date) {
  Object.defineProperty(fx.auth.clock, "now", { configurable: true, writable: true, value: at });
}
function realClock() {
  Object.defineProperty(fx.auth.clock, "now", { configurable: true, get: () => new Date(), set: () => {} });
}

describe("due items are published within 60 seconds, with nobody signed in", () => {
  it("a post due a few seconds from now is published by the worker alone, well inside a minute", async () => {
    realClock();
    const x = await fx.connect("x");
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
      mainText: "Early morning post",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [x],
    });
    if (!saved.ok) throw new Error(saved.message);
    const dueAt = new Date(Date.now() + 3000);
    const q = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: dueAt });
    if (!q.ok) throw new Error(q.message);

    const ctx = {
      blog: null,
      timeZone: "Europe/Berlin",
      accounts: fx.deps,
      media: fx.publish.media,
      log: () => {},
    };
    const modules = socialPublishJobs({ sleep: async () => {} });
    await registerJobs(boss, ctx, modules, { pollingIntervalSeconds: 1 });
    stopPolling = startPolling(boss, ctx, modules, 1);

    const d = await firstDelivery(fx, saved.id);
    const row = await until(
      () => deliveryById(fx, d.id),
      (r) => r.status === "published",
      60_000,
    );
    expect(row.status).toBe("published");
    expect(row.publishedAt!.getTime() - dueAt.getTime()).toBeLessThan(60_000);
    expect(row.lateBySeconds).toBeLessThanOrEqual(60);
    // The post follows its delivery in a second step.
    const post = await until(
      () => postById(fx, saved.id),
      (p) => p.status === "published",
      10_000,
    );
    expect(post.status).toBe("published");
    expect(await control.posted()).toHaveLength(1);
  });
});

describe("a worker that was stopped, then started", () => {
  async function queueAt(accountId: string, text: string, at: Date) {
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
      mainText: text,
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [accountId],
    });
    if (!saved.ok) throw new Error(saved.message);
    const q = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at });
    if (!q.ok) throw new Error(q.message);
    return { postId: saved.id, delivery: await firstDelivery(fx, saved.id) };
  }

  it("publishes what came due in a short outage (20 minutes late) and marks what is over 6 hours late Missed", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    fakeClock(new Date("2027-01-11T00:30:00.000Z"));
    const stale = await queueAt(li, "Early item", new Date("2027-01-11T01:00:00.000Z"));
    fakeClock(new Date("2027-01-11T07:00:00.000Z"));
    const short = await queueAt(x, "Nine o'clock item", new Date("2027-01-11T08:00:00.000Z"));

    // The first worker runs and is stopped: from here on nothing publishes.
    const first = createBoss(fx.auth.temp.url);
    await first.start();
    const ctx = {
      blog: null,
      timeZone: "Europe/Berlin",
      accounts: fx.deps,
      media: fx.publish.media,
      log: () => {},
    };
    const modules = socialPublishJobs({ sleep: async () => {} });
    await registerJobs(first, ctx, modules, { pollingIntervalSeconds: 1 });
    await first.stop({ graceful: true, timeout: 5000 });
    fakeClock(new Date("2027-01-11T08:20:00.000Z"));
    await new Promise((r) => setTimeout(r, 1500));
    expect((await deliveryById(fx, short.delivery.id)).status).toBe("pending");

    // The worker starts again at 08:20 and its first pass picks up everything that is due.
    const second = createBoss(fx.auth.temp.url);
    await second.start();
    try {
      await registerJobs(second, ctx, modules, { pollingIntervalSeconds: 1 });
      stopPolling = startPolling(second, ctx, modules, 1);
      const sent = await until(
        () => deliveryById(fx, short.delivery.id),
        (r) => r.status === "published",
        30_000,
      );
      expect(sent.status).toBe("published");
      expect(sent.lateBySeconds).toBe(1200);
      const missed = await until(
        () => deliveryById(fx, stale.delivery.id),
        (r) => r.status === "missed",
        30_000,
      );
      expect(missed.status).toBe("missed");
      expect((await postById(fx, stale.postId)).status).toBe("missed");
      expect((await postById(fx, short.postId)).status).toBe("published");
      const posted = await control.posted();
      expect(posted).toHaveLength(1);
      expect(JSON.stringify(posted)).toContain("Nine o'clock item");
    } finally {
      stopPolling?.();
      stopPolling = null;
      await second.stop({ graceful: false, timeout: 5000 });
    }
  }, 90_000);

  it("is the same when nothing at all is running: deliverOne alone gives the same answers", async () => {
    const x = await fx.connect("x");
    fakeClock(new Date("2027-01-11T07:00:00.000Z"));
    const item = await queueAt(x, "Quiet item", new Date("2027-01-11T08:00:00.000Z"));
    fakeClock(new Date("2027-01-11T08:20:00.000Z"));
    expect((await deliverOne(fx.publish, item.delivery.id)).done).toBe("published");
  });
});
