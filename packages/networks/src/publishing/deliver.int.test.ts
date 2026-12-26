import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notifications, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { approveSocialPost, scheduleSocialPost } from "./approval";
import { BACKOFF_MINUTES, deliverOne, dueDeliveryIds, MAX_ATTEMPTS } from "./deliver";
import { queueSocialPost, retryFailedDeliveries, saveSocialPost, loadVisiblePost } from "./posts";
import { createPublishFixture, type PublishFixture } from "./testing";

let fx: PublishFixture;
let control: ReturnType<typeof mockControl>;
beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(notifications);
  fx.auth.clock.now = new Date();
});

async function queued(accountIds: string[], text = "Release notes are up") {
  const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
    mainText: text,
    link: null,
    mediaIds: [],
    variants: {},
    accountIds,
  });
  if (!saved.ok) throw new Error(saved.message);
  const q = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null });
  if (!q.ok) throw new Error(q.message);
  return saved.id;
}
const rowsOf = (postId: string) =>
  fx.auth.db.select().from(socialDeliveries).where(eq(socialDeliveries.socialPostId, postId));
const statusOf = async (postId: string) =>
  (await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, postId)))[0]!.status;
async function deliverAll(postId: string) {
  const out = [];
  for (const d of await rowsOf(postId)) out.push(await deliverOne(fx.publish, d.id));
  return out;
}

describe("notices about a published post", () => {
  const publishedFor = async (memberId: string) =>
    (await fx.auth.db.select().from(notifications).where(eq(notifications.memberId, memberId))).filter(
      (n) => n.kind === "social.published",
    );
  const nameOf = async (id: string) =>
    (await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, id)))[0]!.name;

  it("one notice per post names every account it reached, also when they finish together", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    const id = await queued([x, li]);
    const ids = (await rowsOf(id)).map((d) => d.id);
    await Promise.all(ids.map((d) => deliverOne(fx.publish, d)));
    const notices = await publishedFor(fx.auth.ownerId);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.link).toBe(`/compose?post=${id}`);
    expect(notices[0]!.message).toBe(
      `Published to LinkedIn (${await nameOf(li)}), X (${await nameOf(x)}): Release notes are up`,
    );
  });

  it("names only the accounts that worked, and says nothing when none did", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    await control.fail({ service: "x", status: 0, duplicate: true, times: null, method: "POST" });
    await deliverAll(await queued([x, li]));
    const notices = await publishedFor(fx.auth.ownerId);
    expect(notices.map((n) => n.message)).toEqual([
      `Published to LinkedIn (${await nameOf(li)}): Release notes are up`,
    ]);
    await fx.auth.db.delete(notifications);
    await deliverAll(await queued([x]));
    expect(await publishedFor(fx.auth.ownerId)).toEqual([]);
    await control.clearFaults();
  });

  it("tells the author and the approver, and nobody else", async () => {
    const writer = await fx.memberWithRole("writer@example.com", "writer");
    const editor = await fx.memberWithRole("editor@example.com", "editor");
    const bystander = await fx.memberWithRole("second-editor@example.com", "editor");
    const saved = await saveSocialPost(fx.publish, writer, {
      mainText: "Release notes are up",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [await fx.connect("x")],
    });
    if (!saved.ok) throw new Error(saved.message);
    const at = new Date(fx.auth.clock.now.getTime() + 60_000);
    expect(await scheduleSocialPost(fx.publish, writer, saved.id, { at })).toMatchObject({ ok: true });
    expect(await approveSocialPost(fx.publish, editor, saved.id, {})).toMatchObject({ ok: true });
    fx.auth.clock.advance(61_000);
    await deliverAll(saved.id);
    expect(await publishedFor(writer.memberId)).toHaveLength(1);
    expect(await publishedFor(editor.memberId)).toHaveLength(1);
    expect(await publishedFor(bystander.memberId)).toEqual([]);
  });
});

describe("publishing to each account", () => {
  it("stores the remote id and url per account and marks the post published", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    const id = await queued([x, li]);
    const outcomes = await deliverAll(id);
    expect(outcomes.map((o) => o.done)).toEqual(["published", "published"]);
    const rows = await rowsOf(id);
    for (const r of rows) {
      expect(r.status).toBe("published");
      expect(r.remoteId).toBeTruthy();
      expect(r.remoteUrl).toMatch(/^https?:\/\//);
      expect(r.attemptId).toBeTruthy();
    }
    expect(await statusOf(id)).toBe("published");
    expect(await control.posted()).toHaveLength(2);
  });

  it("partial failure: LinkedIn is published, X failed with the network's reason, retry sends only to X", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    const id = await queued([x, li]);
    await control.fail({ service: "x", status: 0, duplicate: true, method: "POST" });
    await deliverAll(id);
    const rows = await rowsOf(id);
    const rx = rows.find((r) => r.accountId === x)!;
    const rl = rows.find((r) => r.accountId === li)!;
    expect(rl.status).toBe("published");
    expect(rl.remoteUrl).toBeTruthy();
    expect(rx.status).toBe("failed");
    expect(rx.lastError).toMatch(/duplicate/i);
    expect(await statusOf(id)).toBe("partly_failed");
    expect(await control.posted({ network: "linkedin" })).toHaveLength(1);
    expect(await control.posted({ network: "x" })).toHaveLength(0);

    await control.clearFaults();
    const retried = await retryFailedDeliveries(fx.publish, fx.ownerGuard, id);
    expect(retried).toEqual({ ok: true, retried: 1 });
    // Only the failed account is due; LinkedIn is not touched.
    const due = await dueDeliveryIds(fx.publish);
    expect(due).toEqual([rx.id]);
    await deliverOne(fx.publish, rx.id);
    expect(await statusOf(id)).toBe("published");
    expect(await control.posted({ network: "linkedin" })).toHaveLength(1);
    expect(await control.posted({ network: "x" })).toHaveLength(1);
    expect(await retryFailedDeliveries(fx.publish, fx.ownerGuard, id)).toMatchObject({
      code: "nothing_to_retry",
    });
  });

  it("a temporary error backs off 1, 5, 15, 60 minutes, then fails after the last attempt", async () => {
    const x = await fx.connect("x");
    const id = await queued([x]);
    const [d] = await rowsOf(id);
    await control.fail({ service: "x", status: 500, times: null, method: "POST", pathIncludes: "/tweets" });
    const waits: number[] = [];
    for (let n = 1; n <= MAX_ATTEMPTS; n++) {
      const before = fx.auth.clock.now.getTime();
      const out = await deliverOne(fx.publish, d!.id);
      if (n < MAX_ATTEMPTS) {
        expect(out.done).toBe("retry");
        if (out.done === "retry") waits.push((out.at.getTime() - before) / 60_000);
        // Not due until the wait has passed.
        expect((await deliverOne(fx.publish, d!.id)).done).toBe("skipped");
        fx.auth.clock.advance(61 * 60_000);
      } else expect(out.done).toBe("failed");
    }
    expect(waits).toEqual([...BACKOFF_MINUTES]);
    const [after] = await rowsOf(id);
    expect(after!.status).toBe("failed");
    expect(after!.attempts).toBe(MAX_ATTEMPTS);
    expect(await statusOf(id)).toBe("failed");
    expect(await control.posted()).toHaveLength(0);
    expect((await fx.auth.db.select().from(notifications)).some((n) => n.kind === "social.failed")).toBe(
      true,
    );
  });

  it("rate limit: the network's retry-after wins when it is longer", async () => {
    const x = await fx.connect("x");
    const id = await queued([x]);
    const [d] = await rowsOf(id);
    await control.fail({
      service: "x",
      status: 429,
      retryAfterSeconds: 3 * 3600,
      method: "POST",
      pathIncludes: "/tweets",
    });
    const before = fx.auth.clock.now.getTime();
    const out = await deliverOne(fx.publish, d!.id);
    expect(out.done).toBe("retry");
    if (out.done === "retry") expect(out.at.getTime() - before).toBeGreaterThanOrEqual(3 * 3600_000);
  });

  it("revoked access pauses the delivery and marks the account Reconnect needed", async () => {
    const x = await fx.connect("x");
    const id = await queued([x]);
    const [d] = await rowsOf(id);
    await control.fail({ service: "x", status: 401, method: "POST", pathIncludes: "/tweets" });
    const out = await deliverOne(fx.publish, d!.id);
    expect(out.done).toBe("paused");
    const [row] = await rowsOf(id);
    expect(row!.status).toBe("paused");
    const [acc] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, x));
    expect(acc!.status).toBe("reconnect_needed");
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
  });

  it("an account that needs reconnecting pauses its delivery without calling the network", async () => {
    const x = await fx.connect("x");
    const id = await queued([x]);
    await fx.auth.db
      .update(socialAccounts)
      .set({ status: "reconnect_needed" })
      .where(eq(socialAccounts.id, x));
    const [d] = await rowsOf(id);
    const before = (await control.requests({ service: "x", limit: 500 })).length;
    expect((await deliverOne(fx.publish, d!.id)).done).toBe("paused");
    expect(await control.requests({ service: "x", limit: 500 })).toHaveLength(before);
  });

  it("does not send a delivery that is not due, and not for a post that is not queued", async () => {
    const x = await fx.connect("x");
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
      mainText: "later",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [x],
    });
    if (!saved.ok) throw new Error();
    const [d] = await rowsOf(saved.id);
    expect((await deliverOne(fx.publish, d!.id)).done).toBe("skipped");
    const when = new Date(fx.auth.clock.now.getTime() + 3600_000);
    await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: when });
    expect((await deliverOne(fx.publish, d!.id)).done).toBe("skipped");
    fx.auth.clock.advance(2 * 3600_000);
    expect((await deliverOne(fx.publish, d!.id)).done).toBe("published");
  });

  it("two workers claiming the same delivery send once", async () => {
    const x = await fx.connect("x");
    const id = await queued([x]);
    const [d] = await rowsOf(id);
    const results = await Promise.all([deliverOne(fx.publish, d!.id), deliverOne(fx.publish, d!.id)]);
    expect(results.map((r) => r.done).sort()).toEqual(["published", "skipped"]);
    expect(await control.posted()).toHaveLength(1);
  });

  it("only the owner's scope sees a post: a scoped member gets 404 for another app's post", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const id = await queued([x]);
    const { memberId } = await fx.addSocialManager("other@example.com", ["stackly"]);
    const scoped = fx.guardFor(memberId, "other@example.com", ["stackly"]);
    expect(await loadVisiblePost(fx.publish, scoped, id)).toBeNull();
    expect(await retryFailedDeliveries(fx.publish, scoped, id)).toMatchObject({ status: 404 });
  });
});
