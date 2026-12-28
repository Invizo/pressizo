import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, notifications, postShares, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { scheduleSocialPost } from "./approval";
import { saveSocialPost, type PostInput } from "./posts";
import { answerShare, endShare, sharedPost, sharePost, shareState, type ShareSecret } from "./share";
import { createPublishFixture, postById, type PublishFixture } from "./testing";
import type { PublishDeps } from "./types";

let fx: PublishFixture;
let deps: PublishDeps & ShareSecret;
beforeAll(async () => {
  fx = await createPublishFixture();
  deps = { ...fx.publish, secret: "test-secret" };
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(notifications);
  fx.auth.clock.now = new Date("2027-01-10T09:00:00.000Z");
});

const input = (accountIds: string[], over: Partial<PostInput> = {}): PostInput => ({
  mainText: "Hello from the Studio",
  link: null,
  mediaIds: [],
  variants: {},
  accountIds,
  ...over,
});
async function draft(over: Partial<PostInput> = {}, session = fx.ownerGuard) {
  const account = await fx.connect("x");
  const saved = await saveSocialPost(deps, session, input([account], over));
  if (!saved.ok) throw new Error(saved.message);
  return { id: saved.id, account };
}
async function open(postId: string, days = 30, session = fx.ownerGuard) {
  const made = await sharePost(deps, session, postId, { days });
  if (!made.ok) throw new Error(made.message);
  return made.token;
}

describe("a page for the client", () => {
  it("shows the post to whoever has the address, which is kept only as a hash", async () => {
    const file = await fx.addMedia();
    const { id } = await draft({ mediaIds: [file.id] });
    const token = await open(id);
    const shown = await sharedPost(deps, token);
    expect(shown).toMatchObject({
      post: { id, mainText: "Hello from the Studio" },
      accounts: [{ network: "x" }],
      media: [{ id: file.id }],
    });
    const rows = await fx.auth.db.select().from(postShares);
    expect(JSON.stringify(rows)).not.toContain(token);
    const log = await fx.auth.db.select().from(activityLog).where(eq(activityLog.action, "social.shared"));
    expect(JSON.stringify(log)).not.toContain(token);
    expect(log.length).toBeGreaterThan(0);
  });

  it("ends after its time, when a member ends it, and when a new one is made", async () => {
    const { id } = await draft();
    const first = await open(id, 7);
    fx.auth.clock.now = new Date("2027-01-17T08:59:00.000Z");
    expect(await sharedPost(deps, first)).not.toBeNull();
    fx.auth.clock.now = new Date("2027-01-17T09:00:00.000Z");
    expect(await sharedPost(deps, first)).toBeNull();

    const second = await open(id);
    const third = await open(id);
    expect(await sharedPost(deps, second)).toBeNull();
    expect(await sharedPost(deps, third)).not.toBeNull();
    expect(await endShare(deps, fx.ownerGuard, id)).toEqual({ ok: true });
    expect(await sharedPost(deps, third)).toBeNull();
    expect(await answerShare(deps, third, { name: "Kim", good: true, note: null })).toMatchObject({
      status: 404,
    });
    expect(await endShare(deps, fx.ownerGuard, id)).toMatchObject({ status: 409 });
    for (const token of ["", "x", "a".repeat(43), "../../etc"])
      expect(await sharedPost(deps, token)).toBeNull();
  });

  it("cannot be made for a post of other apps, nor for another time than offered", async () => {
    const { id } = await draft();
    const stranger = await fx.memberWithRole("other@example.com", "social_manager", ["another-app"]);
    expect(await sharePost(deps, stranger, id, { days: 7 })).toMatchObject({ status: 404 });
    expect(await endShare(deps, stranger, id)).toMatchObject({ status: 404 });
    expect(await sharePost(deps, fx.ownerGuard, id, { days: 3650 })).toMatchObject({ status: 400 });
  });
});

describe("what the client answers", () => {
  it("reaches the author and approves nothing", async () => {
    const writer = await fx.memberWithRole("writer@example.com", "writer");
    const { id } = await draft({}, writer);
    const token = await open(id);
    await scheduleSocialPost(deps, writer, id, { at: new Date("2027-01-12T09:00:00Z") });
    await fx.auth.db.delete(notifications);
    expect(await answerShare(deps, token, { name: " Kim  Lee ", good: true, note: null })).toEqual({
      ok: true,
    });
    const post = await postById(fx, id);
    expect(post.status).toBe("waiting_approval");
    expect((await shareState(deps, post)).answers).toMatchObject([
      { name: "Kim Lee", good: true, note: null, current: true },
    ]);
    // The author, and the member who sent the page.
    const told = await fx.auth.db.select().from(notifications);
    expect(new Set(told.map((n) => n.memberId))).toEqual(new Set([writer.memberId, fx.auth.ownerId]));
    expect(told[0]!.message).toContain("Kim Lee says the post looks good");
  });

  it("asks for words when something should change, and always for a name", async () => {
    const { id } = await draft();
    const token = await open(id);
    expect(await answerShare(deps, token, { name: "", good: true, note: null })).toMatchObject({
      code: "name_needed",
    });
    expect(await answerShare(deps, token, { name: "Kim", good: false, note: "  " })).toMatchObject({
      code: "note_needed",
    });
    expect(await answerShare(deps, token, { name: "Kim", good: false, note: "Use the new logo" })).toEqual({
      ok: true,
    });
    const [notice] = await fx.auth.db.select().from(notifications);
    expect(notice!.message).toContain("Use the new logo");
    expect(notice!.link).toBe(`/compose?post=${id}`);
  });

  it("is about an earlier version once the post changed, and not when only its time did", async () => {
    const { id, account } = await draft();
    const token = await open(id);
    await answerShare(deps, token, { name: "Kim", good: true, note: null });
    await scheduleSocialPost(deps, fx.ownerGuard, id, { at: new Date("2027-01-12T09:00:00Z") });
    expect((await shareState(deps, await postById(fx, id))).answers[0]!.current).toBe(true);
    await fx.auth.db.update(socialPosts).set({ status: "draft" });
    await saveSocialPost(deps, fx.ownerGuard, input([account], { mainText: "Something else" }), { id });
    expect((await shareState(deps, await postById(fx, id))).answers[0]!.current).toBe(false);
  });

  it("stops at fifty answers to one page", async () => {
    const { id } = await draft();
    const token = await open(id);
    for (let i = 0; i < 50; i++) await answerShare(deps, token, { name: "Kim", good: true, note: null });
    expect(await answerShare(deps, token, { name: "Kim", good: true, note: null })).toMatchObject({
      status: 429,
    });
  });
});
