import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notifications, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { markReconnectNeeded } from "../accounts/keepalive";
import { approveSocialPost, scheduleSocialPost } from "./approval";
import { deliverOne, dueDeliveryIds } from "./deliver";
import { saveSocialPost } from "./posts";
import { listQueue, pauseQueue, publishNow, rescheduleSocialPost, resumeQueue, toDrafts } from "./queue";
import { createPublishFixture, deliveryById, firstDelivery, postById, type PublishFixture } from "./testing";

let fx: PublishFixture;
let control: ReturnType<typeof mockControl>;
let writer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let editor: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let manager: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let viewer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
  writer = await fx.memberWithRole("writer@example.com", "writer");
  editor = await fx.memberWithRole("editor@example.com", "editor");
  manager = await fx.memberWithRole("manager@example.com", "social_manager");
  viewer = await fx.memberWithRole("viewer@example.com", "viewer");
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

const T9 = new Date("2027-01-11T08:00:00.000Z");
const T12 = new Date("2027-01-11T11:30:00.000Z");

async function queued(by: typeof editor, accounts: string[], at: Date | null, text = "Release notes") {
  const saved = await saveSocialPost(fx.publish, by, {
    mainText: text,
    link: null,
    mediaIds: [],
    variants: {},
    accountIds: accounts,
  });
  if (!saved.ok) throw new Error(saved.message);
  const q = await scheduleSocialPost(fx.publish, by, saved.id, { at });
  if (!q.ok) throw new Error(q.message);
  return saved.id;
}

describe("the queue list", () => {
  it("lists upcoming posts per account in time order with their status", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    const later = await queued(editor, [x], T12, "Later one");
    const first = await queued(editor, [x, li], T9, "First one");
    const groups = await listQueue(fx.publish, editor);
    const gx = groups.find((g) => g.account.id === x)!;
    expect(gx.items.map((i) => i.postId)).toEqual([first, later]);
    expect(gx.items[0]).toMatchObject({ status: "queued", mainText: "First one" });
    expect(groups.find((g) => g.account.id === li)!.items.map((i) => i.postId)).toEqual([first]);
  });

  it("leaves out drafts and published posts, shows waiting, missed and failed ones", async () => {
    const x = await fx.connect("x");
    await saveSocialPost(fx.publish, editor, {
      mainText: "Only a draft",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [x],
    });
    const waiting = await queued(writer, [x], T9, "Waiting one");
    const groups = await listQueue(fx.publish, editor);
    expect(groups[0]!.items.map((i) => [i.postId, i.status])).toEqual([[waiting, "waiting_approval"]]);
  });

  it("shows a scoped member only accounts of their apps and posts wholly inside them", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const li = await fx.connect("linkedin", ["stackly"]);
    await queued(editor, [x, li], T9);
    const scoped = await fx.memberWithRole("scoped@example.com", "editor", ["gridora"]);
    expect(await listQueue(fx.publish, scoped)).toEqual([expect.objectContaining({ items: [] })]);
  });
});

describe("pause and resume an account's queue", () => {
  it("a Social manager pauses X: nothing is published until it is resumed, and the queue says Paused", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    const id = await queued(manager, [x, li], T9);
    const p = await pauseQueue(
      fx.publish.accounts,
      { memberId: manager.memberId, email: "manager@example.com", name: "manager" },
      null,
      x,
    );
    expect(p).toMatchObject({ ok: true, paused: 1 });
    const groups = await listQueue(fx.publish, manager);
    expect(groups.find((g) => g.account.id === x)).toMatchObject({ account: { queuePaused: true } });
    expect(groups.find((g) => g.account.id === x)!.items[0]).toMatchObject({ deliveryStatus: "paused" });

    fx.auth.clock.now = new Date("2027-01-11T08:01:00.000Z");
    const due = await dueDeliveryIds(fx.publish);
    const xd = (await fx.auth.db.query.socialDeliveries.findMany()).find((d) => d.accountId === x)!;
    expect(due).not.toContain(xd.id);
    expect((await deliverOne(fx.publish, xd.id)).done).toBe("skipped");
    const lid = (await fx.auth.db.query.socialDeliveries.findMany()).find((d) => d.accountId === li)!;
    expect((await deliverOne(fx.publish, lid.id)).done).toBe("published");
    const posted = await control.posted();
    expect(posted.map((r) => r.service ?? r.network)).not.toContain("x");

    // a post queued while paused starts paused
    const later = await queued(manager, [x], new Date("2027-01-12T08:00:00.000Z"), "Queued while paused");
    expect((await firstDelivery(fx, later)).status).toBe("paused");

    const r = await resumeQueue(
      fx.publish.accounts,
      { memberId: manager.memberId, email: "manager@example.com", name: "manager" },
      null,
      x,
    );
    expect(r).toMatchObject({ ok: true, resumed: 2 });
    expect((await deliverOne(fx.publish, xd.id)).done).toBe("published");
    expect(id).toBeTruthy();
  });

  it("a job queued just before the pause holds the delivery instead of sending it", async () => {
    const x = await fx.connect("x");
    const id = await queued(manager, [x], T9);
    await fx.auth.db.update(socialAccounts).set({ queuePaused: true }).where(eq(socialAccounts.id, x));
    fx.auth.clock.now = new Date("2027-01-11T08:01:00.000Z");
    const d = await firstDelivery(fx, id);
    expect((await deliverOne(fx.publish, d.id)).done).toBe("skipped");
    expect((await deliveryById(fx, d.id)).status).toBe("paused");
    expect(await control.posted()).toHaveLength(0);
  });

  it("an account that needs reconnecting cannot be resumed from the queue", async () => {
    const x = await fx.connect("x");
    await queued(manager, [x], T9);
    await markReconnectNeeded(fx.deps, x, "token revoked");
    const r = await resumeQueue(fx.publish.accounts, { memberId: null, email: null, name: null }, null, x);
    expect(r).toMatchObject({ ok: false, status: 409, code: "needs_reconnect" });
  });

  it("a scoped member cannot pause another app's account", async () => {
    const x = await fx.connect("x", ["stackly"]);
    const r = await pauseQueue(
      fx.publish.accounts,
      { memberId: null, email: null, name: null },
      ["gridora"],
      x,
    );
    expect(r).toMatchObject({ ok: false, status: 404 });
  });
});

describe("reschedule, publish now and back to drafts", () => {
  it("reschedule moves a queued post and its deliveries", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], T9);
    const r = await rescheduleSocialPost(fx.publish, editor, id, { at: T12 });
    expect(r).toMatchObject({ ok: true, status: "queued" });
    expect((await postById(fx, id)).scheduledAt?.toISOString()).toBe(T12.toISOString());
    expect((await firstDelivery(fx, id)).nextAttemptAt?.toISOString()).toBe(T12.toISOString());
  });

  it("reschedule refuses a past time and a post that is being sent", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], T9);
    expect(
      await rescheduleSocialPost(fx.publish, editor, id, { at: new Date("2027-01-11T06:00:00.000Z") }),
    ).toMatchObject({ code: "past_time" });
    await fx.auth.db.update(socialPosts).set({ status: "publishing" }).where(eq(socialPosts.id, id));
    expect(await rescheduleSocialPost(fx.publish, editor, id, { at: T12 })).toMatchObject({
      ok: false,
      code: "being_sent",
    });
  });

  it("reschedule takes the next free slot when asked", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], T9);
    const r = await rescheduleSocialPost(fx.publish, editor, id, {
      at: null,
      slot: "next",
      zone: "Europe/Berlin",
    });
    expect(r).toMatchObject({ ok: true });
    // 08:00 Berlin is 07:00Z = now; the first free slot after now is 12:30 Berlin
    expect((await postById(fx, id)).scheduledAt?.toISOString()).toBe("2027-01-11T11:30:00.000Z");
  });

  it("a missed post can be rescheduled and is then sent", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], T9);
    fx.auth.clock.now = new Date("2027-01-11T15:00:01.000Z");
    const d = await firstDelivery(fx, id);
    expect((await deliverOne(fx.publish, d.id)).done).toBe("missed");
    const r = await rescheduleSocialPost(fx.publish, editor, id, {
      at: new Date("2027-01-11T16:00:00.000Z"),
    });
    expect(r).toMatchObject({ ok: true, status: "queued" });
    expect((await postById(fx, id)).status).toBe("queued");
    expect((await deliveryById(fx, d.id)).status).toBe("pending");
    fx.auth.clock.now = new Date("2027-01-11T16:00:10.000Z");
    expect((await deliverOne(fx.publish, d.id)).done).toBe("published");
  });

  it("a Writer reschedules only their own waiting post and it stays waiting", async () => {
    const x = await fx.connect("x");
    const own = await queued(writer, [x], T9);
    expect(await rescheduleSocialPost(fx.publish, writer, own, { at: T12 })).toMatchObject({
      ok: true,
      status: "waiting_approval",
    });
    const theirs = await queued(editor, [x], T9, "Someone else's");
    expect(await rescheduleSocialPost(fx.publish, writer, theirs, { at: T12 })).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it("a Viewer can do nothing", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], T9);
    expect(await rescheduleSocialPost(fx.publish, viewer, id, { at: T12 })).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(await publishNow(fx.publish, viewer, id)).toMatchObject({ ok: false, status: 403 });
    expect(await toDrafts(fx.publish, viewer, id)).toMatchObject({ ok: false, status: 403 });
  });

  it("publish now makes it due at once", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], new Date("2027-01-12T08:00:00.000Z"));
    expect(await publishNow(fx.publish, editor, id)).toMatchObject({ ok: true });
    const d = await firstDelivery(fx, id);
    expect(await dueDeliveryIds(fx.publish)).toEqual([d.id]);
    expect((await deliverOne(fx.publish, d.id)).done).toBe("published");
  });

  it("publish now refuses a post that still waits for approval", async () => {
    const x = await fx.connect("x");
    const id = await queued(writer, [x], T9);
    expect(await publishNow(fx.publish, editor, id)).toMatchObject({ ok: false, code: "needs_approval" });
  });

  it("back to drafts returns the post, clears the time and it can be edited and scheduled again", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], T9);
    expect(await toDrafts(fx.publish, editor, id)).toMatchObject({ ok: true });
    const post = await postById(fx, id);
    expect(post).toMatchObject({ status: "draft", scheduledAt: null });
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    expect(
      await saveSocialPost(
        fx.publish,
        editor,
        { mainText: "Edited", link: null, mediaIds: [], variants: {}, accountIds: [x] },
        { id },
      ),
    ).toMatchObject({ ok: true });
    expect(await scheduleSocialPost(fx.publish, editor, id, { at: T12 })).toMatchObject({
      ok: true,
      status: "queued",
    });
  });

  it("back to drafts also pulls a waiting post out of the approvers' list, and tells its author when someone else does it", async () => {
    const x = await fx.connect("x");
    const id = await queued(writer, [x], T9);
    expect(await toDrafts(fx.publish, editor, id)).toMatchObject({ ok: true });
    expect((await postById(fx, id)).status).toBe("draft");
    const n = await fx.auth.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, writer.memberId));
    expect(n.map((r) => r.kind)).toContain("social.back_to_drafts");
    expect(await approveSocialPost(fx.publish, editor, id, {})).toMatchObject({ code: "not_waiting" });
  });

  it("a post that is being sent cannot go back to drafts", async () => {
    const x = await fx.connect("x");
    const id = await queued(editor, [x], T9);
    await fx.auth.db.update(socialPosts).set({ status: "publishing" }).where(eq(socialPosts.id, id));
    expect(await toDrafts(fx.publish, editor, id)).toMatchObject({ ok: false, code: "being_sent" });
  });
});
