import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notifications, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { scheduleSocialPost } from "./approval";
import { deliverOne, dueDeliveryIds, MAX_ATTEMPTS } from "./deliver";
import { saveSocialPost } from "./posts";
import { createPublishFixture, deliveryById, firstDelivery, postById, type PublishFixture } from "./testing";

let fx: PublishFixture;
let control: ReturnType<typeof mockControl>;
let writer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let editor: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
  writer = await fx.memberWithRole("writer@example.com", "writer");
  editor = await fx.memberWithRole("editor@example.com", "editor");
  await fx.memberWithRole("stackly-editor@example.com", "editor", ["stackly"]);
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await control.reset();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(notifications);
  fx.auth.mailer.sent.length = 0;
  fx.auth.clock.now = new Date("2027-01-11T08:00:00.000Z");
});

/** A post by the Writer, approved by the Editor, due now. */
async function dueNow(accountId: string) {
  const saved = await saveSocialPost(fx.publish, writer, {
    mainText: "Black Friday stock tips",
    link: null,
    mediaIds: [],
    variants: {},
    accountIds: [accountId],
  });
  if (!saved.ok) throw new Error(saved.message);
  const at = new Date(fx.auth.clock.now.getTime() + 60_000);
  const q = await scheduleSocialPost(fx.publish, writer, saved.id, { at });
  if (!q.ok) throw new Error(q.message);
  const { approveSocialPost } = await import("./approval");
  const a = await approveSocialPost(fx.publish, editor, saved.id, {});
  if (!a.ok) throw new Error(a.message);
  fx.auth.mailer.sent.length = 0; // the request for approval; the tests count what comes after it
  fx.auth.clock.advance(61_000);
  return { postId: saved.id, delivery: await firstDelivery(fx, saved.id) };
}

describe("retries and failure", () => {
  it("rate limited: X says retry after 15 minutes, the next attempt is no earlier", async () => {
    const x = await fx.connect("x");
    const { delivery } = await dueNow(x);
    await control.fail({
      service: "x",
      status: 429,
      retryAfterSeconds: 900,
      method: "POST",
      pathIncludes: "/tweets",
    });
    const before = fx.auth.clock.now.getTime();
    const out = await deliverOne(fx.publish, delivery.id);
    expect(out.done).toBe("retry");
    const row = await deliveryById(fx, delivery.id);
    expect(row.nextAttemptAt!.getTime() - before).toBeGreaterThanOrEqual(15 * 60_000);
    // 14 minutes later it is still not due, after 15 it is
    fx.auth.clock.advance(14 * 60_000);
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    fx.auth.clock.advance(61_000);
    expect(await dueDeliveryIds(fx.publish)).toEqual([delivery.id]);
    expect(fx.auth.mailer.sent).toHaveLength(0);
  });

  it("content rejected as a duplicate: no retry, the post shows why, author and approvers are emailed", async () => {
    const x = await fx.connect("x");
    const { delivery, postId } = await dueNow(x);
    await control.fail({
      service: "x",
      status: 0,
      duplicate: true,
      times: 1,
      method: "POST",
      pathIncludes: "/tweets",
    });
    const out = await deliverOne(fx.publish, delivery.id);
    expect(out).toMatchObject({ done: "failed" });
    const row = await deliveryById(fx, delivery.id);
    expect(row).toMatchObject({ status: "failed", errorKind: "permanent", attempts: 1 });
    expect(row.lastError).toContain("the network rejected this as a duplicate");
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    fx.auth.clock.advance(24 * 3600_000);
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    expect((await postById(fx, postId)).status).toBe("failed");
    expect(await control.posted()).toHaveLength(0);
    const to = fx.auth.mailer.sent.map((m) => m.to).sort();
    expect(to).toEqual(["editor@example.com", "owner@example.com", "writer@example.com"].sort());
    const mail = fx.auth.mailer.to("writer@example.com")[0]!;
    expect(mail.text).toContain("the network rejected this as a duplicate");
    expect(mail.text).toContain(postId);
  });

  it("a final temporary failure after 5 attempts keeps the post and emails once", async () => {
    const x = await fx.connect("x");
    const { delivery, postId } = await dueNow(x);
    await control.fail({ service: "x", status: 500, times: null, method: "POST", pathIncludes: "/tweets" });
    for (let n = 1; n <= MAX_ATTEMPTS; n++) {
      await deliverOne(fx.publish, delivery.id);
      fx.auth.clock.advance(61 * 60_000);
    }
    const row = await deliveryById(fx, delivery.id);
    expect(row.status).toBe("failed");
    expect(row.lastError).toContain("5 times");
    const post = await postById(fx, postId);
    expect(post.mainText).toBe("Black Friday stock tips");
    expect(fx.auth.mailer.to("writer@example.com")).toHaveLength(1);
    expect(fx.auth.mailer.to("editor@example.com")).toHaveLength(1);
    // approvers who cannot see the account are not emailed
    expect(fx.auth.mailer.to("stackly-editor@example.com")).toHaveLength(0);
  });

  it("revoked access is not a failure email: the post pauses and is not retried", async () => {
    const x = await fx.connect("x");
    const { delivery } = await dueNow(x);
    await control.fail({ service: "x", status: 401, times: 1, method: "POST", pathIncludes: "/tweets" });
    const out = await deliverOne(fx.publish, delivery.id);
    expect(out.done).toBe("paused");
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    expect(fx.auth.mailer.to("writer@example.com")).toHaveLength(0);
  });

  it("the email failing does not undo the failure record", async () => {
    const x = await fx.connect("x");
    const { delivery } = await dueNow(x);
    const original = fx.auth.mailer.send.bind(fx.auth.mailer);
    fx.auth.mailer.send = async () => {
      throw new Error("mail is down");
    };
    await control.fail({
      service: "x",
      status: 0,
      duplicate: true,
      times: 1,
      method: "POST",
      pathIncludes: "/tweets",
    });
    expect((await deliverOne(fx.publish, delivery.id)).done).toBe("failed");
    fx.auth.mailer.send = original;
    expect((await deliveryById(fx, delivery.id)).status).toBe("failed");
    expect(
      (await fx.auth.db.select().from(notifications).where(eq(notifications.memberId, writer.memberId))).some(
        (n) => n.kind === "social.failed",
      ),
    ).toBe(true);
  });
});
