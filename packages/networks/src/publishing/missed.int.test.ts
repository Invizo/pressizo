import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, notifications, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { deliverOne, dueDeliveryIds } from "./deliver";
import { queueSocialPost, saveSocialPost } from "./posts";
import { createPublishFixture, deliveryById, firstDelivery, postById, type PublishFixture } from "./testing";
import { statusView } from "./view";
import { loadVisiblePost } from "./posts";

let fx: PublishFixture;
let control: ReturnType<typeof mockControl>;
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
  await fx.auth.db.delete(notifications);
  fx.auth.clock.now = new Date("2027-01-11T07:00:00.000Z");
});

async function scheduled(accountId: string, at: Date) {
  const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
    mainText: "Morning post",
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

describe("missed items after downtime", () => {
  it("short outage: due at 09:00, back at 09:20, it is published and the record says 20 minutes late", async () => {
    const x = await fx.connect("x");
    const { delivery, postId } = await scheduled(x, new Date("2027-01-11T09:00:00.000Z"));
    fx.auth.clock.now = new Date("2027-01-11T09:20:00.000Z");
    expect(await dueDeliveryIds(fx.publish)).toEqual([delivery.id]);
    const out = await deliverOne(fx.publish, delivery.id);
    expect(out.done).toBe("published");
    const row = await deliveryById(fx, delivery.id);
    expect(row.lateBySeconds).toBe(1200);
    expect((await postById(fx, postId)).status).toBe("published");
    const view = statusView((await loadVisiblePost(fx.publish, fx.ownerGuard, postId))!);
    expect(view.deliveries[0]!.lateBySeconds).toBe(1200);
    expect(await control.posted()).toHaveLength(1);
  });

  it("6 hours late exactly is still published", async () => {
    const x = await fx.connect("x");
    const { delivery } = await scheduled(x, new Date("2027-01-11T09:00:00.000Z"));
    fx.auth.clock.now = new Date("2027-01-11T15:00:00.000Z");
    expect((await deliverOne(fx.publish, delivery.id)).done).toBe("published");
  });

  it("longer outage: more than 6 hours late is marked Missed, nothing is sent and the author is told", async () => {
    const x = await fx.connect("x");
    const { delivery, postId } = await scheduled(x, new Date("2027-01-11T09:00:00.000Z"));
    fx.auth.clock.now = new Date("2027-01-11T15:00:01.000Z");
    const out = await deliverOne(fx.publish, delivery.id);
    expect(out).toMatchObject({ done: "missed" });
    expect((await deliveryById(fx, delivery.id)).status).toBe("missed");
    expect((await postById(fx, postId)).status).toBe("missed");
    expect(await control.posted()).toHaveLength(0);
    // not picked up again
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    expect((await deliverOne(fx.publish, delivery.id)).done).toBe("skipped");
    const notices = await fx.auth.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, fx.auth.ownerId));
    expect(notices.some((n) => n.kind === "social.missed")).toBe(true);
    expect(
      (await fx.auth.db.select().from(activityLog).where(eq(activityLog.action, "social.delivery_missed")))
        .length,
    ).toBe(1);
  });

  it("a retry that is waiting is not judged by the original time", async () => {
    const x = await fx.connect("x");
    const { delivery } = await scheduled(x, new Date("2027-01-11T09:00:00.000Z"));
    fx.auth.clock.now = new Date("2027-01-11T09:00:00.000Z");
    await control.fail({ service: "x", status: 500, times: 1, method: "POST", pathIncludes: "/tweets" });
    expect((await deliverOne(fx.publish, delivery.id)).done).toBe("retry");
    fx.auth.clock.now = new Date("2027-01-11T09:01:30.000Z");
    expect((await deliverOne(fx.publish, delivery.id)).done).toBe("published");
  });
});
