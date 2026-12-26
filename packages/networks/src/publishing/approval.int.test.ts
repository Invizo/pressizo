import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  members,
  notifications,
  roles,
  socialAccounts,
  socialPosts,
} from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { approveSocialPost, listWaitingApproval, scheduleSocialPost, sendBackSocialPost } from "./approval";
import { deliverOne, dueDeliveryIds } from "./deliver";
import { saveSocialPost } from "./posts";
import { createPublishFixture, firstDelivery, postById, type PublishFixture } from "./testing";

let fx: PublishFixture;
let writer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let editor: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let manager: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
beforeAll(async () => {
  fx = await createPublishFixture();
  writer = await fx.memberWithRole("writer@example.com", "writer");
  editor = await fx.memberWithRole("editor@example.com", "editor");
  manager = await fx.memberWithRole("manager@example.com", "social_manager");
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(notifications);
  fx.auth.mailer.sent.length = 0;
  fx.auth.clock.now = new Date("2027-01-10T10:00:00.000Z");
});

const TOMORROW_9 = new Date("2027-01-11T08:00:00.000Z");

async function draft(by: typeof writer, accountIds: string[]) {
  const saved = await saveSocialPost(fx.publish, by, {
    mainText: "New release is out",
    link: null,
    mediaIds: [],
    variants: {},
    accountIds,
  });
  if (!saved.ok) throw new Error(saved.message);
  return saved.id;
}
const noticesOf = (memberId: string) =>
  fx.auth.db.select().from(notifications).where(eq(notifications.memberId, memberId));

describe("approval", () => {
  it("a Writer's social post waits for approval, is listed for approvers and is not published", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    const r = await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    expect(r).toMatchObject({ ok: true, status: "waiting_approval" });
    expect((await postById(fx, id)).status).toBe("waiting_approval");

    const waiting = await listWaitingApproval(fx.publish, editor);
    expect(waiting.map((w) => w.id)).toEqual([id]);
    expect(waiting[0]).toMatchObject({
      authorName: "writer",
      accounts: [expect.objectContaining({ network: "x" })],
    });

    // Even when the time has come, nothing is sent while it waits.
    fx.auth.clock.now = new Date("2027-01-11T09:00:00.000Z");
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    const d = await firstDelivery(fx, id);
    expect(await deliverOne(fx.publish, d.id)).toMatchObject({ done: "skipped" });
    expect(
      await fx.auth.db.select().from(activityLog).where(eq(activityLog.action, "social.submitted")),
    ).toHaveLength(1);
  });

  it("tells the approvers in the Studio, and not the people who cannot approve", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    expect((await noticesOf(editor.memberId)).map((n) => n.kind)).toContain("social.approval_needed");
    expect((await noticesOf(manager.memberId)).map((n) => n.kind)).toContain("social.approval_needed");
    expect(await noticesOf(writer.memberId)).toHaveLength(0);
  });

  it("only approvers whose apps cover the post's accounts see it and are told", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const other = await fx.memberWithRole("other@example.com", "editor", ["stackly"]);
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    expect(await listWaitingApproval(fx.publish, other)).toEqual([]);
    expect(await noticesOf(other.memberId)).toHaveLength(0);
    const r = await approveSocialPost(fx.publish, other, id, {});
    expect(r).toMatchObject({ ok: false, status: 404 });
  });

  it("an approver whose role is limited to other apps is not told", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const [role] = await fx.auth.db
      .insert(roles)
      .values({ name: "Stackly approver", permissions: ["social.approve"], appScope: ["stackly"] })
      .returning();
    const [other] = await fx.auth.db
      .insert(members)
      .values({ email: "stackly-approver@example.com", roleId: role!.id })
      .returning();
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    expect(await noticesOf(other!.id)).toHaveLength(0);
    expect(fx.auth.mailer.to("stackly-approver@example.com")).toEqual([]);
  });

  it("emails the approvers what waits, for which accounts and until when, and not the sender", async () => {
    const x = await fx.connect("x");
    const [account] = await fx.auth.db.select().from(socialAccounts).where(eq(socialAccounts.id, x));
    const id = await draft(writer, [x]);
    await scheduleSocialPost({ ...fx.publish, timeZone: "Europe/Berlin" }, writer, id, { at: TOMORROW_9 });
    const to = fx.auth.mailer.sent.map((m) => m.to);
    expect(to).toEqual(expect.arrayContaining(["editor@example.com", "manager@example.com"]));
    expect(new Set(to).size).toBe(to.length);
    expect(to).not.toContain("writer@example.com");
    const mail = fx.auth.mailer.to("editor@example.com")[0]!;
    expect(mail.subject).toBe("writer sent a post for your approval");
    expect(mail.text).toContain(`X (${account!.name})`);
    expect(mail.text).toContain("11 Jan 2027, 09:00 (Europe/Berlin)");
    expect(mail.text).toContain("New release is out");
    expect(mail.text).toContain("https://studio.example.com/queue");
  });

  it("says that the approver chooses the time when the writer left it empty", async () => {
    const id = await draft(writer, [await fx.connect("x")]);
    await scheduleSocialPost(fx.publish, writer, id, { at: null });
    expect(fx.auth.mailer.to("editor@example.com")[0]!.text).toContain("No time was chosen.");
  });

  it("emails nobody about a post that needs no approval, and a mail server that is down stops nothing", async () => {
    const x = await fx.connect("x");
    await scheduleSocialPost(fx.publish, editor, await draft(editor, [x]), { at: TOMORROW_9 });
    expect(fx.auth.mailer.sent).toEqual([]);
    const id = await draft(writer, [x]);
    const original = fx.auth.mailer.send.bind(fx.auth.mailer);
    fx.auth.mailer.send = async () => {
      throw new Error("mail is down");
    };
    const r = await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    fx.auth.mailer.send = original;
    expect(r).toMatchObject({ ok: true, status: "waiting_approval" });
    expect((await noticesOf(editor.memberId)).map((n) => n.kind)).toContain("social.approval_needed");
  });

  it("a member with the schedule permission queues straight away", async () => {
    const x = await fx.connect("x");
    const id = await draft(editor, [x]);
    const r = await scheduleSocialPost(fx.publish, editor, id, { at: TOMORROW_9 });
    expect(r).toMatchObject({ ok: true, status: "queued" });
  });

  it("approval puts the post into the queue at its time and tells the author", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    const r = await approveSocialPost(fx.publish, editor, id, {});
    expect(r).toMatchObject({ ok: true, status: "queued" });
    const post = await postById(fx, id);
    expect(post).toMatchObject({ status: "queued", approvedBy: editor.memberId });
    expect(post.scheduledAt?.toISOString()).toBe(TOMORROW_9.toISOString());
    expect((await noticesOf(writer.memberId)).map((n) => n.kind)).toContain("social.approved");
    fx.auth.clock.now = new Date("2027-01-11T08:00:30.000Z");
    expect((await dueDeliveryIds(fx.publish)).length).toBe(1);
  });

  it("a member who cannot approve is refused", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    expect(await approveSocialPost(fx.publish, writer, id, {})).toMatchObject({ ok: false, status: 403 });
    expect(await sendBackSocialPost(fx.publish, writer, id, { note: "no" })).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it("send back needs a note, returns the post to drafts and shows the note to the author", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    expect(await sendBackSocialPost(fx.publish, editor, id, { note: "  " })).toMatchObject({
      ok: false,
      code: "note_needed",
    });
    expect(
      await sendBackSocialPost(fx.publish, editor, id, { note: "Shorten the first line" }),
    ).toMatchObject({
      ok: true,
    });
    const post = await postById(fx, id);
    expect(post).toMatchObject({ status: "draft", reviewNote: "Shorten the first line", scheduledAt: null });
    const notice = (await noticesOf(writer.memberId)).find((n) => n.kind === "social.sent_back");
    expect(notice?.message).toContain("Shorten the first line");
    // the author can change it and send it again
    const again = await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    expect(again).toMatchObject({ ok: true, status: "waiting_approval" });
    expect((await postById(fx, id)).reviewNote).toBeNull();
  });

  it("approval after the slot has passed needs a new time first", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    fx.auth.clock.now = new Date("2027-01-11T09:30:00.000Z"); // 10:30 Berlin, slot passed
    const refused = await approveSocialPost(fx.publish, editor, id, {});
    expect(refused).toMatchObject({ ok: false, status: 409, code: "needs_new_time" });
    expect((await postById(fx, id)).status).toBe("waiting_approval");
    // a new time that is also in the past is refused
    expect(
      await approveSocialPost(fx.publish, editor, id, { at: new Date("2027-01-11T09:00:00.000Z") }),
    ).toMatchObject({ ok: false, code: "past_time" });
    const later = new Date("2027-01-11T16:00:00.000Z");
    expect(await approveSocialPost(fx.publish, editor, id, { at: later })).toMatchObject({
      ok: true,
      status: "queued",
    });
    expect((await postById(fx, id)).scheduledAt?.toISOString()).toBe(later.toISOString());
  });

  it("a post sent for approval with no time needs the approver to choose one", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    expect(await scheduleSocialPost(fx.publish, writer, id, { at: null })).toMatchObject({
      ok: true,
      status: "waiting_approval",
    });
    expect(await approveSocialPost(fx.publish, editor, id, {})).toMatchObject({ code: "needs_new_time" });
    expect(await approveSocialPost(fx.publish, editor, id, { at: TOMORROW_9 })).toMatchObject({ ok: true });
  });

  it("approval re-checks the account: a post for an account that needs reconnecting is not queued", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    await scheduleSocialPost(fx.publish, writer, id, { at: TOMORROW_9 });
    await fx.auth.db
      .update(socialAccounts)
      .set({ status: "reconnect_needed" })
      .where(eq(socialAccounts.id, x));
    expect(await approveSocialPost(fx.publish, editor, id, {})).toMatchObject({
      ok: false,
      code: "needs_reconnect",
    });
  });

  it("only posts that are waiting can be approved or sent back", async () => {
    const x = await fx.connect("x");
    const id = await draft(writer, [x]);
    expect(await approveSocialPost(fx.publish, editor, id, {})).toMatchObject({
      ok: false,
      code: "not_waiting",
    });
    expect(await sendBackSocialPost(fx.publish, editor, id, { note: "x" })).toMatchObject({
      ok: false,
      code: "not_waiting",
    });
  });
});
