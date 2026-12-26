import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, ideas, socialAccounts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import { createIdea } from "@studio/core/plan/ideas";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { convertIdeaToSocial } from "./idea-social";
import {
  deleteSocialDraft,
  listSocialPosts,
  loadVisiblePost,
  queueSocialPost,
  saveSocialPost,
  type PostInput,
} from "./posts";
import { createPublishFixture, type PublishFixture } from "./testing";

let fx: PublishFixture;
beforeAll(async () => {
  fx = await createPublishFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  fx.auth.clock.now = new Date("2027-01-10T09:00:00.000Z");
});

const input = (over: Partial<PostInput> = {}): PostInput => ({
  mainText: "Hello from the Studio",
  link: null,
  mediaIds: [],
  variants: {},
  accountIds: [],
  ...over,
});

describe("saving and queueing social posts", () => {
  it("keeps the chosen accounts as pending deliveries and edits only drafts", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, input({ accountIds: [x, li] }));
    if (!saved.ok) throw new Error(saved.message);
    const rows = await fx.auth.db
      .select()
      .from(socialDeliveries)
      .where(eq(socialDeliveries.socialPostId, saved.id));
    expect(rows.map((r) => r.status)).toEqual(["pending", "pending"]);

    const again = await saveSocialPost(
      fx.publish,
      fx.ownerGuard,
      input({ accountIds: [x], mainText: "Edited" }),
      {
        id: saved.id,
      },
    );
    expect(again.ok).toBe(true);
    const after = await loadVisiblePost(fx.publish, fx.ownerGuard, saved.id);
    expect(after!.deliveries.map((d) => d.accountId)).toEqual([x]);
    expect(after!.post.mainText).toBe("Edited");
  });

  it("keeps X's own version and refuses a link that is not a web address", async () => {
    const x = await fx.connect("x");
    const bad = await saveSocialPost(
      fx.publish,
      fx.ownerGuard,
      input({ accountIds: [x], link: "javascript:alert(1)" }),
    );
    expect(bad).toMatchObject({ ok: false, code: "bad_link" });
    const ok = await saveSocialPost(
      fx.publish,
      fx.ownerGuard,
      input({ accountIds: [x], variants: { x: { text: "short" }, bluesky: {} } }),
    );
    if (!ok.ok) throw new Error(ok.message);
    const post = await loadVisiblePost(fx.publish, fx.ownerGuard, ok.id);
    expect(post!.post.variants).toEqual({ x: { text: "short" } });
  });

  it("answers 404 for an account or file outside the member's apps", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const { memberId } = await fx.addSocialManager("stack@example.com", ["stackly"]);
    const scoped = fx.guardFor(memberId, "stack@example.com", ["stackly"]);
    const res = await saveSocialPost(fx.publish, scoped, input({ accountIds: [x] }));
    expect(res).toMatchObject({ ok: false, status: 404, code: "account_not_found" });
    const file = await fx.addMedia({ appSlug: "gridora" });
    const y = await fx.connect("linkedin", ["stackly"]);
    const res2 = await saveSocialPost(fx.publish, scoped, input({ accountIds: [y], mediaIds: [file.id] }));
    expect(res2).toMatchObject({ ok: false, status: 404, code: "media_not_found" });
  });

  it("refuses to queue a post with problems and says which", async () => {
    const x = await fx.connect("x");
    const ig = await fx.connect("instagram");
    const saved = await saveSocialPost(
      fx.publish,
      fx.ownerGuard,
      input({ accountIds: [x, ig], mainText: "a".repeat(313) }),
    );
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.check.problems.map((p) => p.message)).toEqual([
      "X allows 280 characters. This is 313.",
      "Instagram needs an image or video",
    ]);
    const queued = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null });
    expect(queued).toMatchObject({ ok: false, status: 422, code: "problems" });
    const [post] = await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, saved.id));
    expect(post!.status).toBe("draft");
  });

  it("queues now or for later, logs it, and refuses past times and a second queueing", async () => {
    const x = await fx.connect("x");
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, input({ accountIds: [x] }));
    if (!saved.ok) throw new Error(saved.message);
    const past = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, {
      at: new Date("2027-01-10T08:00:00Z"),
    });
    expect(past).toMatchObject({ ok: false, code: "past_time" });
    const later = new Date("2027-01-11T09:00:00Z");
    const done = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: later });
    expect(done).toMatchObject({ ok: true, status: "queued" });
    const [d] = await fx.auth.db
      .select()
      .from(socialDeliveries)
      .where(eq(socialDeliveries.socialPostId, saved.id));
    expect(d!.nextAttemptAt!.toISOString()).toBe(later.toISOString());
    expect(await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null })).toMatchObject({
      ok: false,
      code: "not_draft",
      message: "This post is already queued.",
    });
    const log = await fx.auth.db.select().from(activityLog);
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["social.created", "social.scheduled"]));
  });
});

describe("the author of a draft", () => {
  it("is the email address when the member has not set a name, also for drafts saved without one", async () => {
    const nameless = { ...fx.ownerGuard, member: { ...fx.ownerGuard.member, name: "" } };
    const saved = await saveSocialPost(fx.publish, nameless, input());
    if (!saved.ok) throw new Error(saved.message);
    const older = { mainText: "Saved earlier", authorId: nameless.member.id, authorName: "" };
    await fx.auth.db.insert(socialPosts).values(older);
    const named = await saveSocialPost(fx.publish, fx.ownerGuard, input({ mainText: "Named" }));
    if (!named.ok) throw new Error(named.message);

    const drafts = await listSocialPosts(fx.publish, nameless, { status: "draft" });
    expect(Object.fromEntries(drafts.map(({ post }) => [post.mainText, post.authorName]))).toEqual({
      "Hello from the Studio": "owner@example.com",
      "Saved earlier": "owner@example.com",
      Named: "owner",
    });
  });
});

describe("deleting a draft", () => {
  const rowOf = async (id: string) =>
    (await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, id)))[0];
  const deletions = async (id: string) =>
    (await fx.auth.db.select().from(activityLog).where(eq(activityLog.targetId, id))).filter(
      (entry) => entry.action === "social.draft_deleted",
    );

  it("removes the draft with its deliveries and records who deleted what", async () => {
    const x = await fx.connect("x");
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, input({ accountIds: [x] }));
    if (!saved.ok) throw new Error(saved.message);
    expect(await deleteSocialDraft(fx.publish, fx.ownerGuard, saved.id, { ip: "203.0.113.7" })).toEqual({
      ok: true,
    });
    expect(await rowOf(saved.id)).toBeUndefined();
    const left = await fx.auth.db
      .select()
      .from(socialDeliveries)
      .where(eq(socialDeliveries.socialPostId, saved.id));
    expect(left).toEqual([]);
    expect(await deletions(saved.id)).toEqual([
      expect.objectContaining({
        memberId: fx.ownerGuard.member.id,
        actorEmail: fx.ownerGuard.member.email,
        targetType: "social_post",
        targetId: saved.id,
        targetLabel: "Hello from the Studio",
        ip: "203.0.113.7",
      }),
    ]);
  });

  it("keeps the idea it came from, without the link", async () => {
    await fx.auth.db.delete(ideas);
    const made = await createIdea(fx.auth.db, fx.ownerGuard, { text: "Stock tips", appSlug: "gridora" });
    if (!made.ok) throw new Error(made.message);
    const draft = await convertIdeaToSocial(fx.publish, fx.ownerGuard, made.id);
    if (!draft.ok) throw new Error(draft.message);
    expect(await deleteSocialDraft(fx.publish, fx.ownerGuard, draft.id)).toEqual({ ok: true });
    const [idea] = await fx.auth.db.select().from(ideas).where(eq(ideas.id, made.id));
    expect(idea).toMatchObject({ text: "Stock tips", socialPostId: null });
  });

  it("refuses every post that is not a draft, says why and changes nothing", async () => {
    const x = await fx.connect("x");
    for (const status of [
      "queued",
      "waiting_approval",
      "publishing",
      "published",
      "partly_failed",
      "failed",
      "missed",
    ] as const) {
      const saved = await saveSocialPost(fx.publish, fx.ownerGuard, input({ accountIds: [x] }));
      if (!saved.ok) throw new Error(saved.message);
      await fx.auth.db.update(socialPosts).set({ status }).where(eq(socialPosts.id, saved.id));
      expect(await deleteSocialDraft(fx.publish, fx.ownerGuard, saved.id), status).toMatchObject({
        ok: false,
        status: 409,
        code: "not_draft",
      });
      expect((await rowOf(saved.id))?.status).toBe(status);
      expect(await deletions(saved.id)).toEqual([]);
    }
  });

  it("answers 404 for a draft outside the member's apps and for one that does not exist", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const saved = await saveSocialPost(fx.publish, fx.ownerGuard, input({ accountIds: [x] }));
    if (!saved.ok) throw new Error(saved.message);
    const { memberId } = await fx.addSocialManager("stack-delete@example.com", ["stackly"]);
    const scoped = fx.guardFor(memberId, "stack-delete@example.com", ["stackly"]);
    expect(await deleteSocialDraft(fx.publish, scoped, saved.id)).toMatchObject({ ok: false, status: 404 });
    expect((await rowOf(saved.id))?.status).toBe("draft");
    for (const id of ["00000000-0000-4000-8000-000000000000", "not-an-id"])
      expect(await deleteSocialDraft(fx.publish, fx.ownerGuard, id)).toMatchObject({
        ok: false,
        status: 404,
      });
    expect(await deletions(saved.id)).toEqual([]);
  });
});
