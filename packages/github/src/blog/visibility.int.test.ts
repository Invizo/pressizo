import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveDraft } from "@studio/core/blog/draft";
import { goesLive, leavesSite } from "@studio/core/blog/site";
import { REGISTRY_SITE } from "@studio/core/testing/site";
import { apps, media, notifications, postRevisions, posts, repoConnection } from "@studio/core/db/schema";
import { listNotices } from "@studio/core/notifications/notify";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { createBranch, listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { connectRepository } from "../connection";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "../testing";
import { actorOf } from "./create";
import type { PostDeps } from "./save";
import {
  cancelSchedule,
  listDuePosts,
  makeHidden,
  makeVisible,
  publishDuePost,
  schedulePost,
} from "./visibility";

let fx: GithubFixture;
let deps: PostDeps;
let writerId = "";
let WRITER: GuardSession;
let EDITOR: GuardSession;
const PATH = "src/content/blog/gridora/sync-stock.md";
const session = (id: string, email: string, perms: string[]): GuardSession => ({
  member: { id, email, name: "Test Member", appScope: null },
  role: { id: "r", key: null, name: "R", permissions: perms },
});

beforeAll(async () => {
  fx = await createGithubFixture();
  writerId = await fx.auth.addMember("writer@example.com");
  WRITER = session(writerId, "writer@example.com", ["blog.view", "blog.write"]);
  EDITOR = session(fx.auth.ownerId, "owner@example.com", ["blog.view", "blog.write", "blog.publish"]);
  deps = {
    db: fx.deps.db,
    timeZone: "Europe/Berlin",
    now: () => fx.auth.clock.now,
    github: fx.deps,
    store: { get: async () => Buffer.from([]) },
  };
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  fx.auth.clock.now = new Date("2027-12-20T10:00:00.000Z");
  await mockControl(fx.mockUrl).clearFaults();
  await fx.deps.db.delete(notifications);
  await fx.deps.db.delete(postRevisions);
  await fx.deps.db.delete(posts);
  await fx.deps.db.delete(media);
  await fx.deps.db.delete(repoConnection);
  await connectRepository(fx.deps, TEST_ACTOR, {
    installationId: "1001",
    repository: MOCK_REPO,
    branch: "main",
  });
  await fx.deps.db
    .insert(apps)
    .values({ slug: "gridora", name: "Gridora", blogEnabled: true })
    .onConflictDoUpdate({ target: apps.slug, set: { blogEnabled: true } });
});

async function newPost(over: Partial<typeof posts.$inferInsert> = {}) {
  const [row] = await fx.deps.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "sync-stock",
      title: "Sync stock",
      description: "How stock stays in step.",
      date: "2027-12-20",
      body: "Hello.\n",
      authorId: writerId,
      authorName: "Test Member",
      ...over,
    })
    .returning();
  return row!;
}
const get = async (id: string) => (await fx.deps.db.select().from(posts).where(eq(posts.id, id)))[0]!;

describe("make visible and hidden", () => {
  it("commits draft: false, marks the post visible and says it goes live after the next deploy", async () => {
    const p = await newPost({ status: "in_review", reviewNote: "old" });
    const res = await makeVisible(deps, EDITOR, actorOf(EDITOR), p.id);
    expect(res).toMatchObject({ ok: true });
    expect(res.ok && res.message).toContain(goesLive(REGISTRY_SITE, "main"));
    expect(listFiles()[PATH]).toContain("draft: false");
    expect(await get(p.id)).toMatchObject({ status: "visible", scheduledAt: null, reviewNote: null });
  });

  it("on a branch the site is not built from, no answer promises that the site changes", async () => {
    const p = await newPost();
    createBranch("stage");
    await fx.deps.db.update(repoConnection).set({ branch: "stage" });
    const said = async (result: ReturnType<typeof makeVisible>) => {
      const res = await result;
      return res.ok ? res.message : `refused: ${res.message}`;
    };
    const scheduled = await said(schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00"));
    const shown = await said(makeVisible(deps, EDITOR, actorOf(EDITOR), p.id));
    const hidden = await said(makeHidden(deps, EDITOR, actorOf(EDITOR), p.id));
    expect(scheduled).toContain(goesLive(REGISTRY_SITE, "stage"));
    expect(shown).toContain(goesLive(REGISTRY_SITE, "stage"));
    expect(hidden).toContain(leavesSite(REGISTRY_SITE, "stage"));
  });

  it("needs the permission to make visible", async () => {
    const p = await newPost();
    expect(await makeVisible(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject({ ok: false, status: 403 });
    expect(listFiles()[PATH]).toBeUndefined();
  });

  it("does not change anything when a check fails", async () => {
    const p = await newPost({ description: "" });
    expect(await makeVisible(deps, EDITOR, actorOf(EDITOR), p.id)).toMatchObject({ ok: false, status: 422 });
    expect((await get(p.id)).status).toBe("hidden");
  });

  it("hides a visible post again with draft: true", async () => {
    const p = await newPost();
    await makeVisible(deps, EDITOR, actorOf(EDITOR), p.id);
    expect(await makeHidden(deps, EDITOR, actorOf(EDITOR), p.id)).toMatchObject({ ok: true });
    expect(listFiles()[PATH]).toContain("draft: true");
    expect((await get(p.id)).status).toBe("hidden");
  });
});

describe("notices about a published post", () => {
  const publishedFor = async (memberId: string) =>
    (await listNotices(deps.db, memberId)).filter((n) => n.kind === "post.published");

  it("tells the author when someone else makes the post visible, and not the person who did it", async () => {
    const p = await newPost();
    await makeVisible(deps, EDITOR, actorOf(EDITOR), p.id);
    expect(await publishedFor(writerId)).toEqual([
      expect.objectContaining({
        message: `Test Member published "Sync stock". ${goesLive(REGISTRY_SITE, "main")}`,
        link: `/posts/${p.id}`,
        read: false,
      }),
    ]);
    expect(await publishedFor(fx.auth.ownerId)).toEqual([]);
  });

  it("tells nobody when the author publishes their own post, or when publishing fails", async () => {
    const own = await newPost({ authorId: fx.auth.ownerId });
    expect(await makeVisible(deps, EDITOR, actorOf(EDITOR), own.id)).toMatchObject({ ok: true });
    const broken = await newPost({ slug: "broken", description: "" });
    expect(await makeVisible(deps, EDITOR, actorOf(EDITOR), broken.id)).toMatchObject({ ok: false });
    expect(await publishedFor(fx.auth.ownerId)).toEqual([]);
    expect(await publishedFor(writerId)).toEqual([]);
  });

  it("tells the author and the member who scheduled it when a scheduled post goes out, once", async () => {
    const p = await newPost();
    await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00");
    expect(await publishedFor(writerId)).toEqual([]);
    fx.auth.clock.now = new Date("2027-12-21T08:00:30.000Z");
    await publishDuePost(deps, p.id, { finalAttempt: false });
    await publishDuePost(deps, p.id, { finalAttempt: false });
    for (const id of [writerId, fx.auth.ownerId])
      expect((await publishedFor(id)).map((n) => n.message)).toEqual([
        `The scheduled post "Sync stock" was published. ${goesLive(REGISTRY_SITE, "main")}`,
      ]);
  });
});

describe("scheduled visibility", () => {
  it("schedules for 21 December 09:00 Europe/Berlin and the worker commits draft: false at that time", async () => {
    const p = await newPost();
    const res = await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00");
    expect(res).toMatchObject({ ok: true });
    expect(res.ok && res.message).toContain("21 Dec 2027, 09:00");
    const row = await get(p.id);
    expect(row.status).toBe("scheduled");
    expect(row.scheduledAt?.toISOString()).toBe("2027-12-21T08:00:00.000Z");
    expect(listFiles()[PATH]).toContain("draft: true");

    expect(await listDuePosts(deps.db, fx.auth.clock.now)).toEqual([]);
    expect(await publishDuePost(deps, p.id, { finalAttempt: false })).toEqual({ done: "skipped" });

    fx.auth.clock.now = new Date("2027-12-21T08:00:30.000Z");
    expect((await listDuePosts(deps.db, fx.auth.clock.now)).map((d) => d.id)).toEqual([p.id]);
    expect(await publishDuePost(deps, p.id, { finalAttempt: false })).toEqual({ done: "published" });
    expect(listFiles()[PATH]).toContain("draft: false");
    expect(await get(p.id)).toMatchObject({ status: "visible", scheduledAt: null });
    expect(await listDuePosts(deps.db, fx.auth.clock.now)).toEqual([]);
  });

  it("publishes the saved text, not an unsaved autosave made after scheduling", async () => {
    const p = await newPost();
    await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00");
    await saveDraft(deps.db, EDITOR, p.id, { body: "Half written thought", fields: {} }, fx.auth.clock.now);
    fx.auth.clock.now = new Date("2027-12-21T08:01:00.000Z");
    await publishDuePost(deps, p.id, { finalAttempt: false });
    expect(listFiles()[PATH]).toContain("Hello.");
    expect(listFiles()[PATH]).not.toContain("Half written");
    expect((await get(p.id)).draftBody).toBe("Half written thought");
  });

  it("refuses a time in the past and a time that does not exist", async () => {
    const p = await newPost();
    expect(await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-19T09:00")).toMatchObject({
      ok: false,
      code: "in_the_past",
    });
    expect(await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2028-03-26T02:30")).toMatchObject({
      ok: false,
      code: "bad_time",
    });
    expect(await schedulePost(deps, WRITER, actorOf(WRITER), p.id, "2027-12-21T09:00")).toMatchObject({
      ok: false,
      status: 403,
    });
    expect((await get(p.id)).status).toBe("hidden");
  });

  it("cancelling the schedule takes the post back to hidden so the worker leaves it alone", async () => {
    const p = await newPost();
    await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00");
    expect(await cancelSchedule(deps, EDITOR, actorOf(EDITOR), p.id)).toMatchObject({ ok: true });
    fx.auth.clock.now = new Date("2027-12-22T00:00:00.000Z");
    expect(await listDuePosts(deps.db, fx.auth.clock.now)).toEqual([]);
    expect((await get(p.id)).status).toBe("hidden");
  });

  it("GitHub down at the scheduled time: retries keep the post scheduled, the last one shows Failed to publish with the reason", async () => {
    const p = await newPost();
    await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00");
    fx.auth.clock.now = new Date("2027-12-21T08:00:30.000Z");
    await mockControl(fx.mockUrl).fail({ service: "github", status: 503, times: 100 });

    const first = await publishDuePost(deps, p.id, { finalAttempt: false });
    expect(first.done).toBe("retry");
    expect(await get(p.id)).toMatchObject({ status: "scheduled" });
    expect((await get(p.id)).lastError).toBeTruthy();

    const last = await publishDuePost(deps, p.id, { finalAttempt: true });
    expect(last.done).toBe("failed");
    const row = await get(p.id);
    expect(row.status).toBe("failed");
    expect(row.lastError).toBeTruthy();
    expect(listFiles()[PATH]).toContain("draft: true");
    const notices = await listNotices(deps.db, fx.auth.ownerId);
    expect(notices[0]).toMatchObject({ kind: "post.publish_failed" });
    expect(notices[0]!.message).toContain("failed to publish");
  });

  it("Retry after a failed publish commits it when GitHub is back", async () => {
    const p = await newPost();
    await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00");
    fx.auth.clock.now = new Date("2027-12-21T08:00:30.000Z");
    await mockControl(fx.mockUrl).fail({ service: "github", status: 503, times: 100 });
    await publishDuePost(deps, p.id, { finalAttempt: true });
    await mockControl(fx.mockUrl).clearFaults();
    expect(await makeVisible(deps, EDITOR, actorOf(EDITOR), p.id)).toMatchObject({ ok: true });
    expect(await get(p.id)).toMatchObject({ status: "visible", lastError: null });
  });

  it("a post that no longer passes its checks fails at once, without waiting for retries", async () => {
    const p = await newPost();
    await schedulePost(deps, EDITOR, actorOf(EDITOR), p.id, "2027-12-21T09:00");
    await fx.deps.db.update(posts).set({ description: "" }).where(eq(posts.id, p.id));
    fx.auth.clock.now = new Date("2027-12-21T08:00:30.000Z");
    expect((await publishDuePost(deps, p.id, { finalAttempt: false })).done).toBe("failed");
    expect((await get(p.id)).status).toBe("failed");
  });
});
