import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, ideas, posts, repoConnection } from "@studio/core/db/schema";
import { createIdea } from "@studio/core/plan/ideas";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { connectRepository } from "../connection";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "../testing";
import { actorOf } from "./create";
import { convertIdeaToBlog, scheduleIdeaBlog } from "./idea-blog";
import type { PostDeps } from "./save";

let fx: GithubFixture;
let deps: PostDeps;
const SLOTS = ["09:00", "17:00"];
const session = (...permissions: string[]): GuardSession => ({
  member: { id: fx.auth.ownerId, email: "owner@example.com", name: "Owner", appScope: null },
  role: { id: "r", key: null, name: "R", permissions },
});
const publisher = () => session("blog.view", "blog.write", "blog.publish");

beforeAll(async () => {
  fx = await createGithubFixture();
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
  await fx.deps.db.delete(ideas);
  await fx.deps.db.delete(posts);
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

async function drafted(plannedFor: string | null, title: string, description = "What to check first.") {
  const made = await createIdea(
    fx.deps.db,
    publisher(),
    { text: "Stock tips", kind: "blog", appSlug: "gridora", plannedFor },
    { timeZone: "Europe/Berlin", now: new Date("2027-12-01T10:00:00.000Z") },
  );
  if (!made.ok) throw new Error(made.code);
  const post = await convertIdeaToBlog(deps, publisher(), actorOf(publisher()), made.id, {
    title,
    description,
    body: "Count.",
  });
  if (!post.ok) throw new Error(post.code);
  return { ideaId: made.id, postId: post.id };
}
const read = async (id: string) => (await fx.deps.db.select().from(posts).where(eq(posts.id, id)))[0]!;

describe("a drafted blog idea, scheduled for the time it was planned for", () => {
  it("takes the first posting time of the planned day; the next post of that day takes the next one", async () => {
    const a = await drafted("2027-12-22", "First");
    const b = await drafted("2027-12-22", "Second");
    expect(await scheduleIdeaBlog(deps, publisher(), actorOf(publisher()), a.ideaId, SLOTS)).toMatchObject({
      ok: true,
      at: new Date("2027-12-22T08:00:00.000Z"),
    });
    expect(await scheduleIdeaBlog(deps, publisher(), actorOf(publisher()), b.ideaId, SLOTS)).toMatchObject({
      ok: true,
      at: new Date("2027-12-22T16:00:00.000Z"),
    });
    expect(await read(a.postId)).toMatchObject({
      status: "scheduled",
      date: "2027-12-22",
      scheduledAt: new Date("2027-12-22T08:00:00.000Z"),
    });
    expect(listFiles()["src/content/blog/gridora/first.md"]).toContain("draft: true");
  });

  it("a month without a day gives the post the date of the time it got", async () => {
    const a = await drafted("2028-02", "February post");
    await scheduleIdeaBlog(deps, publisher(), actorOf(publisher()), a.ideaId, SLOTS);
    expect(await read(a.postId)).toMatchObject({
      date: "2028-02-01",
      scheduledAt: new Date("2028-02-01T08:00:00.000Z"),
    });
  });

  it("needs the permission to publish, and stays hidden without it", async () => {
    const a = await drafted("2027-12-22", "First");
    const writer = session("blog.view", "blog.write");
    expect(await scheduleIdeaBlog(deps, writer, actorOf(writer), a.ideaId, SLOTS)).toMatchObject({
      ok: false,
      status: 403,
    });
    expect((await read(a.postId)).status).toBe("hidden");
  });

  it("stays hidden and keeps its date when a publishing check fails or the planned day is over", async () => {
    const bad = await drafted("2028-02", "No description", "");
    const before = (await read(bad.postId)).date;
    expect(await scheduleIdeaBlog(deps, publisher(), actorOf(publisher()), bad.ideaId, SLOTS)).toMatchObject({
      ok: false,
      status: 422,
    });
    expect(await read(bad.postId)).toMatchObject({ status: "hidden", date: before });
    const late = await drafted("2027-12-19", "Too late");
    expect(await scheduleIdeaBlog(deps, publisher(), actorOf(publisher()), late.ideaId, SLOTS)).toMatchObject(
      { ok: false, code: "no_planned_time" },
    );
  });
});
