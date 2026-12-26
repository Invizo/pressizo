import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, media, postRevisions, posts, repoConnection } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { connectRepository } from "../connection";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "../testing";
import { moveScheduledPost } from "./calendar-move";
import { actorOf } from "./create";
import type { PostDeps } from "./save";

let fx: GithubFixture;
let deps: PostDeps;
let EDITOR: GuardSession;
let VIEWER: GuardSession;
const session = (
  id: string,
  email: string,
  perms: string[],
  scope: string[] | null = null,
): GuardSession => ({
  member: { id, email, name: "Test Member", appScope: scope },
  role: { id: "r", key: null, name: "R", permissions: perms },
});

beforeAll(async () => {
  fx = await createGithubFixture();
  const viewerId = await fx.auth.addMember("viewer@example.com");
  VIEWER = session(viewerId, "viewer@example.com", ["blog.view"]);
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
  fx.auth.clock.now = new Date("2027-12-14T10:00:00.000Z");
  await mockControl(fx.mockUrl).clearFaults();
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
      date: "2027-12-14",
      body: "Hello.\n",
      authorName: "Test Member",
      status: "scheduled",
      scheduledAt: new Date("2027-12-21T08:00:00.000Z"), // Tuesday 09:00 Berlin
      ...over,
    })
    .returning();
  return row!;
}
const get = async (id: string) => (await fx.deps.db.select().from(posts).where(eq(posts.id, id)))[0]!;

describe("moving a scheduled blog post on the calendar", () => {
  it("moves it to Friday at the same time, still scheduled, logged", async () => {
    const p = await newPost();
    const r = await moveScheduledPost(deps, EDITOR, actorOf(EDITOR), p.id, { day: "2027-12-24" });
    expect(r).toMatchObject({ ok: true });
    expect(await get(p.id)).toMatchObject({ status: "scheduled" });
    expect((await get(p.id)).scheduledAt?.toISOString()).toBe("2027-12-24T08:00:00.000Z");
    const [entry] = await fx.deps.db.select().from(activityLog).orderBy(desc(activityLog.id)).limit(1);
    expect(entry).toMatchObject({ action: "post.scheduled", targetId: p.id });
  });

  it("takes a chosen time, and refuses the past, a made-up time and a post that is not scheduled", async () => {
    const p = await newPost();
    expect(
      await moveScheduledPost(deps, EDITOR, actorOf(EDITOR), p.id, { day: "2027-12-22", time: "16:30" }),
    ).toMatchObject({ ok: true });
    expect((await get(p.id)).scheduledAt?.toISOString()).toBe("2027-12-22T15:30:00.000Z");
    expect(await moveScheduledPost(deps, EDITOR, actorOf(EDITOR), p.id, { day: "2027-12-10" })).toMatchObject(
      { ok: false, code: "in_the_past" },
    );
    expect(await moveScheduledPost(deps, EDITOR, actorOf(EDITOR), p.id, { day: "nope" })).toMatchObject({
      ok: false,
      code: "bad_time",
    });
    const live = await newPost({ slug: "live", status: "visible", scheduledAt: null });
    expect(
      await moveScheduledPost(deps, EDITOR, actorOf(EDITOR), live.id, { day: "2027-12-24" }),
    ).toMatchObject({ ok: false, code: "not_movable" });
  });

  it("a Viewer cannot move it, and an app outside the scope is not found", async () => {
    const p = await newPost();
    expect(await moveScheduledPost(deps, VIEWER, actorOf(VIEWER), p.id, { day: "2027-12-24" })).toMatchObject(
      { ok: false, status: 403 },
    );
    const other = session(EDITOR.member.id, "owner@example.com", ["blog.view", "blog.publish"], ["stackly"]);
    expect(await moveScheduledPost(deps, other, actorOf(other), p.id, { day: "2027-12-24" })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect((await get(p.id)).scheduledAt?.toISOString()).toBe("2027-12-21T08:00:00.000Z");
  });
});
