import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { followerSnapshots, metricSnapshots } from "@studio/core/db/schema";
import { deliverOne } from "@studio/networks/publishing/deliver";
import { queueSocialPost, saveSocialPost } from "@studio/networks/publishing/posts";
import {
  createPublishFixture,
  firstDelivery,
  type PublishFixture,
} from "@studio/networks/publishing/testing";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { ANALYTICS_FOLLOWERS, ANALYTICS_METRICS, analyticsJobs } from "./analytics";
import { allJobs, createBoss, registerJobs } from "./index";

let fx: PublishFixture;
let boss: PgBoss;
beforeAll(async () => {
  fx = await createPublishFixture();
  boss = createBoss(fx.auth.temp.url);
  await boss.start();
});
afterAll(async () => {
  await boss.stop({ graceful: false, timeout: 5000 });
  await fx.close();
});

async function until<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
}

describe("analytics jobs", () => {
  it("are part of allJobs and scheduled", () => {
    expect(allJobs().map((j) => j.name)).toEqual(
      expect.arrayContaining([ANALYTICS_METRICS, ANALYTICS_FOLLOWERS]),
    );
    expect(analyticsJobs().every((j) => j.schedule?.cron)).toBe(true);
  });

  it("are skipped, with the reason logged, without account settings", async () => {
    const lines: string[] = [];
    const names = await registerJobs(
      boss,
      { blog: null, timeZone: "Europe/Berlin", accounts: null, log: (l) => lines.push(l) },
      analyticsJobs(),
    );
    expect(names).toEqual([]);
    expect(lines.join("\n")).toContain("account settings are not available");
  });

  it("take a due metric reading and a follower snapshot when run by the queue", async () => {
    resetAll();
    const t0 = new Date("2026-12-14T08:00:00.000Z");
    fx.auth.clock.now = t0;
    const x = await fx.connect("x");
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
      mainText: "Queue test",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [x],
    });
    if (!saved.ok) throw new Error(saved.message);
    await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null });
    const d = await firstDelivery(fx, saved.id);
    expect((await deliverOne(fx.publish, d.id)).done).toBe("published");
    fx.auth.clock.now = new Date(t0.getTime() + 3_700_000);
    const ctx = { blog: null, accounts: fx.deps, timeZone: "Europe/Berlin", log: () => {} };
    await registerJobs(boss, ctx, analyticsJobs(), { pollingIntervalSeconds: 1 });
    await boss.send(ANALYTICS_METRICS, {});
    await boss.send(ANALYTICS_FOLLOWERS, {});
    const snaps = await until(
      () => fx.auth.db.select().from(metricSnapshots),
      (r) => r.length > 0,
    );
    expect(snaps.map((s) => s.window)).toEqual(["1h"]);
    const followers = await until(
      () => fx.auth.db.select().from(followerSnapshots),
      (r) => r.length > 0,
    );
    expect(followers).toHaveLength(1);
  });
});
