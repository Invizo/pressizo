import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  notifications,
  shortLinkClicks,
  shortLinks,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { countClick, shortLinkTarget } from "@studio/core/links/short-links";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { commentOne, dueCommentIds } from "./comment";
import { deliverOne } from "./deliver";
import {
  checkSocialPost,
  loadVisiblePost,
  queueSocialPost,
  retryFailedComments,
  saveSocialPost,
  type PostInput,
} from "./posts";
import { createPublishFixture, firstDelivery, postById, type PublishFixture } from "./testing";
import type { PublishDeps } from "./types";
import { statusView } from "./view";

let fx: PublishFixture;
let control: ReturnType<typeof mockControl>;
const BLOG = "https://example.com/blog/first-post?ref=social";

beforeAll(async () => {
  fx = await createPublishFixture();
  control = mockControl(fx.mockUrl);
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(shortLinks);
  await fx.auth.db.delete(notifications);
  fx.auth.clock.now = new Date();
});

const input = (accountId: string, over: Partial<PostInput> = {}): PostInput => ({
  mainText: "Release notes are up",
  link: null,
  mediaIds: [],
  variants: {},
  accountIds: [accountId],
  firstComment: `Read more: ${BLOG}.`,
  ...over,
});

/** Saves, queues and publishes a post on one account. Its first comment is not sent yet. */
async function published(accountId: string, over: Partial<PostInput> = {}, deps = fx.publish) {
  const saved = await saveSocialPost(deps, fx.ownerGuard, input(accountId, over));
  if (!saved.ok) throw new Error(saved.message);
  const q = await queueSocialPost(deps, fx.ownerGuard, saved.id, { at: null });
  if (!q.ok) throw new Error(q.message);
  const d = await firstDelivery(fx, saved.id);
  expect(await deliverOne(deps, d.id)).toMatchObject({ done: "published" });
  return { postId: saved.id, id: d.id };
}
const row = async (id: string) =>
  (await fx.auth.db.select().from(socialDeliveries).where(eq(socialDeliveries.id, id)))[0]!;
const comments = async () => (await control.posted()).filter((p) => p.extra.replyTo);
const later = (minutes: number) => {
  fx.auth.clock.now = new Date(fx.auth.clock.now.getTime() + minutes * 60_000);
};

describe("first comment", () => {
  it("is added under the published post, once", async () => {
    const { postId, id } = await published(await fx.connect("x"));
    expect(await dueCommentIds(fx.publish)).toEqual([id]);
    expect(await comments()).toEqual([]);
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "published" });
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "skipped" });
    expect(await comments()).toMatchObject([
      { text: `Read more: ${BLOG}.`, extra: { replyTo: (await row(id)).remoteId } },
    ]);
    expect(await dueCommentIds(fx.publish)).toEqual([]);
    const detail = await loadVisiblePost(fx.publish, fx.ownerGuard, postId);
    expect(statusView(detail!).deliveries[0]).toMatchObject({
      comment: { status: "published", error: null },
      clicks: null,
    });
  });

  it("two workers at the same moment send it once", async () => {
    const { id } = await published(await fx.connect("linkedin"));
    await Promise.all([commentOne(fx.publish, id), commentOne(fx.publish, id)]);
    expect(await comments()).toHaveLength(1);
  });

  it("is not wanted on a network whose permission this Studio has not asked for", async () => {
    const settings = fx.publish.accounts.settings;
    const without = {
      ...fx.publish,
      accounts: {
        ...fx.publish.accounts,
        settings: { ...settings, threads: { ...settings.threads, comments: false } },
      },
    };
    const { id } = await published(await fx.connect("threads"), {}, without);
    expect((await row(id)).commentStatus).toBeNull();
    expect(await dueCommentIds(without)).toEqual([]);
  });

  it("a refused comment leaves the post published, tells the author, and a member can try again", async () => {
    const { postId, id } = await published(await fx.connect("linkedin"));
    await control.fail({ service: "linkedin", status: 403, times: 1, method: "POST" });
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "failed" });
    expect((await postById(fx, postId)).status).toBe("published");
    expect(await row(id)).toMatchObject({ status: "published", commentStatus: "failed" });
    expect((await row(id)).commentError).toContain("reconnect it");
    const told = (await fx.auth.db.select().from(notifications)).filter((n) => n.kind === "social.failed");
    expect(told).toHaveLength(1);
    expect(told[0]!.message).toContain("first comment");

    expect(await retryFailedComments(fx.publish, fx.ownerGuard, postId)).toEqual({ ok: true, retried: 1 });
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "published" });
    expect(await retryFailedComments(fx.publish, fx.ownerGuard, postId)).toMatchObject({ ok: false });
    expect((await control.posted()).filter((p) => !p.extra.replyTo)).toHaveLength(1);
  });

  it("a member who may not see the post cannot retry its comment", async () => {
    const { postId, id } = await published(await fx.connect("linkedin"));
    await fx.auth.db.update(socialDeliveries).set({ commentStatus: "failed" });
    const stranger = await fx.memberWithRole("other@example.com", "social_manager", ["another-app"]);
    expect(await retryFailedComments(fx.publish, stranger, postId)).toMatchObject({ ok: false, status: 404 });
    expect((await row(id)).commentStatus).toBe("failed");
  });

  it("waits and tries again when the network limits the rate", async () => {
    const { id } = await published(await fx.connect("linkedin"));
    await control.fail({ service: "linkedin", status: 429, times: 1, method: "POST" });
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "retry" });
    expect(await dueCommentIds(fx.publish)).toEqual([]);
    later(2);
    expect(await dueCommentIds(fx.publish)).toEqual([id]);
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "published" });
  });

  it("an unknown outcome is repeated only where the network recognises the repeat", async () => {
    const li = await published(await fx.connect("linkedin"));
    await control.fail({ service: "linkedin", status: 503, times: 1, method: "POST" });
    expect(await commentOne(fx.publish, li.id)).toMatchObject({ done: "failed" });
    expect((await row(li.id)).commentError).toContain("may be there already");

    const x = await published(await fx.connect("x"));
    await control.fail({ service: "x", status: 503, times: 1, method: "POST" });
    expect(await commentOne(fx.publish, x.id)).toMatchObject({ done: "retry" });
  });

  it("a worker that died while sending: X sends again with the same key, LinkedIn asks a member to look", async () => {
    for (const [network, done] of [
      ["x", "published"],
      ["linkedin", "failed"],
    ] as const) {
      const { id } = await published(await fx.connect(network));
      const attempt = "11111111-1111-4111-8111-111111111111";
      await fx.auth.db
        .update(socialDeliveries)
        .set({ commentStatus: "sending", commentAttemptId: attempt, commentAt: fx.auth.clock.now })
        .where(eq(socialDeliveries.id, id));
      expect(await commentOne(fx.publish, id)).toMatchObject({ done: "skipped" });
      later(16);
      expect(await dueCommentIds(fx.publish)).toEqual([id]);
      expect(await commentOne(fx.publish, id)).toMatchObject({ done });
      expect((await row(id)).commentAttemptId).toBe(network === "x" ? attempt : null);
    }
    expect(await comments()).toHaveLength(1);
  });

  it("waits while the account has to be reconnected or its queue is paused, and gives up after 6 hours", async () => {
    const account = await fx.connect("linkedin");
    const { id } = await published(account);
    const setAccount = (patch: Partial<typeof socialAccounts.$inferInsert>) =>
      fx.auth.db.update(socialAccounts).set(patch).where(eq(socialAccounts.id, account));
    await setAccount({ status: "reconnect_needed" });
    expect(await dueCommentIds(fx.publish)).toEqual([]);
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "waiting" });
    expect(await row(id)).toMatchObject({ commentStatus: "waiting", commentAttempts: 0 });
    await setAccount({ status: "connected", queuePaused: true });
    expect(await dueCommentIds(fx.publish)).toEqual([]);
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "skipped" });
    await setAccount({ queuePaused: false });
    later(6 * 60 + 1);
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "failed" });
    expect(await comments()).toEqual([]);
  });

  it("is checked against the network's limit before it is queued", async () => {
    const account = await fx.connect("x");
    const result = await checkSocialPost(
      fx.publish,
      fx.ownerGuard,
      input(account, { firstComment: "a".repeat(281) }),
    );
    expect(result).toMatchObject({ ok: true, check: { ok: false } });
    if (result.ok) expect(result.check.byNetwork.x!.comment).toEqual({ count: 281, max: 280, over: true });
  });
});

describe("a thread", () => {
  const thread = (parts: string[], firstComment: string | null = null): Partial<PostInput> => ({
    mainText: "The whole story",
    firstComment,
    variants: { x: { text: "Part one", thread: parts }, bluesky: { text: "Part one", thread: parts } },
  });

  it("sends each part under the one before, once, and the first comment last", async () => {
    const { postId, id } = await published(
      await fx.connect("x"),
      thread(["Part two", "Part three"], "Guide"),
    );
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "published" });
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "skipped" });
    const after = await row(id);
    expect(after.threadIds).toHaveLength(2);
    const sent = await comments();
    expect(sent.map((p) => [p.text, p.extra.replyTo])).toEqual([
      ["Part two", after.remoteId],
      ["Part three", after.threadIds[0]],
      ["Guide", after.threadIds[1]],
    ]);
    const detail = await loadVisiblePost(fx.publish, fx.ownerGuard, postId);
    expect(statusView(detail!).deliveries[0]).toMatchObject({
      thread: { status: "published", sent: 3, total: 3, error: null },
      comment: { status: "published" },
    });
  });

  it("without a first comment ends with its last part", async () => {
    const { id } = await published(await fx.connect("x"), thread(["Part two"]));
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "published" });
    expect(await row(id)).toMatchObject({ commentStatus: "published", commentRemoteId: null });
    expect(await comments()).toHaveLength(1);
  });

  it("goes on with the part that failed, and says how far it is", async () => {
    const { postId, id } = await published(
      await fx.connect("x"),
      thread(["Part two", "Part three"], "Guide"),
    );
    // The first part is accepted, the second one refused.
    await fx.auth.db
      .update(socialPosts)
      .set({ variants: { x: { text: "Part one", thread: ["Part two"] } }, firstComment: null })
      .where(eq(socialPosts.id, postId));
    await commentOne(fx.publish, id);
    await fx.auth.db
      .update(socialPosts)
      .set({
        variants: { x: { text: "Part one", thread: ["Part two", "Part three"] } },
        firstComment: "Guide",
      })
      .where(eq(socialPosts.id, postId));
    await fx.auth.db.update(socialDeliveries).set({ commentStatus: "waiting" });
    await control.fail({ service: "x", status: 403, times: 1, method: "POST" });
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "failed" });
    const detail = await loadVisiblePost(fx.publish, fx.ownerGuard, postId);
    expect(statusView(detail!).deliveries[0]).toMatchObject({
      status: "published",
      thread: { status: "failed", sent: 2, total: 3 },
      comment: { status: "waiting", error: null },
    });
    const told = (await fx.auth.db.select().from(notifications)).filter((n) => n.kind === "social.failed");
    expect(told[0]!.message).toContain("stopped after part 2 of 3");

    expect(await retryFailedComments(fx.publish, fx.ownerGuard, postId)).toEqual({ ok: true, retried: 1 });
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "published" });
    expect((await comments()).map((p) => p.text)).toEqual(["Part two", "Part three", "Guide"]);
  });

  it("on Bluesky every part names the first post as the root of the thread", async () => {
    const { id } = await published(await fx.connect("bluesky"), thread(["Part two", "Part three"]));
    expect(await commentOne(fx.publish, id)).toMatchObject({ done: "published" });
    const { remoteId } = await row(id);
    expect((await comments()).map((p) => p.extra.root)).toEqual([remoteId, remoteId]);
  });

  it("is not sent on a network that has none", async () => {
    const { id } = await published(await fx.connect("linkedin"), {
      firstComment: null,
      variants: { linkedin: { thread: ["Part two"] } },
    });
    expect((await row(id)).commentStatus).toBeNull();
  });
});

describe("short links", () => {
  it("go out in place of the link and of addresses in the first comment, and count clicks per account", async () => {
    const { postId, id } = await published(await fx.connect("x"), { link: BLOG, shortLinks: true });
    await commentOne(fx.publish, id);
    const links = await fx.auth.db.select().from(shortLinks);
    expect(links).toMatchObject([{ target: BLOG, deliveryId: id }]);
    const short = `${fx.publish.accounts.appUrl}/l/${links[0]!.code}`;
    const sent = await control.posted();
    expect(sent.find((p) => !p.extra.replyTo)!.text).toContain(short);
    expect(sent.find((p) => p.extra.replyTo)!.text).toBe(`Read more: ${short}.`);

    const target = await shortLinkTarget(fx.auth.db, links[0]!.code);
    expect(target!.target).toBe(BLOG);
    await countClick(fx.auth.db, target!.id, new Date("2026-12-27T10:05:00Z"));
    await countClick(fx.auth.db, target!.id, new Date("2026-12-27T10:55:00Z"));
    await countClick(fx.auth.db, target!.id, new Date("2026-12-27T11:00:00Z"));
    expect(await fx.auth.db.select().from(shortLinkClicks)).toHaveLength(2);
    const detail = await loadVisiblePost(fx.publish, fx.ownerGuard, postId);
    expect(statusView(detail!).deliveries[0]!.clicks).toBe(3);

    // The published post still shows the link, so it keeps working after the post is gone from the Studio.
    await fx.auth.db.delete(socialPosts);
    expect((await shortLinkTarget(fx.auth.db, links[0]!.code))!.target).toBe(BLOG);
  });

  it("keep the original address when nobody outside can reach this Studio", async () => {
    const local: PublishDeps = {
      ...fx.publish,
      accounts: { ...fx.publish.accounts, appUrl: "http://localhost:3010" },
    };
    await published(await fx.connect("x"), { link: BLOG, shortLinks: true }, local);
    expect(await fx.auth.db.select().from(shortLinks)).toEqual([]);
    expect((await control.posted())[0]!.text).toContain(BLOG);
  });

  it("a second try sends the same short link", async () => {
    const account = await fx.connect("linkedin");
    const saved = await saveSocialPost(
      fx.publish,
      fx.ownerGuard,
      input(account, { link: BLOG, shortLinks: true }),
    );
    if (!saved.ok) throw new Error(saved.message);
    await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at: null });
    const { id } = await firstDelivery(fx, saved.id);
    await control.fail({ service: "linkedin", status: 429, times: 1, method: "POST" });
    expect(await deliverOne(fx.publish, id)).toMatchObject({ done: "retry" });
    later(2);
    expect(await deliverOne(fx.publish, id)).toMatchObject({ done: "published" });
    expect(await fx.auth.db.select().from(shortLinks)).toHaveLength(1);
  });
});
