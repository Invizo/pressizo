import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { postById } from "@studio/core/blog/list";
import { apps, media, postRevisions, posts, repoConnection } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { actorOf } from "@studio/github/blog/create";
import { schedulePost } from "@studio/github/blog/visibility";
import type { PostDeps } from "@studio/github/blog/save";
import { connectRepository } from "@studio/github/connection";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "@studio/github/testing";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { BLOG_PUBLISH_SWEEP, blogPublishJobs } from "./blog-publish";
import { createBoss, registerJobs } from "./index";
import type { PgBoss } from "pg-boss";

let fx: GithubFixture;
let deps: PostDeps;
let boss: PgBoss;
let EDITOR: GuardSession;
const PATH = "src/content/blog/gridora/sync-stock.md";

async function until<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
}

beforeAll(async () => {
  fx = await createGithubFixture();
  EDITOR = {
    member: { id: fx.auth.ownerId, email: "owner@example.com", name: "Owner", appScope: null },
    role: { id: "r", key: null, name: "R", permissions: ["blog.view", "blog.write", "blog.publish"] },
  };
  deps = {
    db: fx.deps.db,
    timeZone: "Europe/Berlin",
    now: () => fx.auth.clock.now,
    github: fx.deps,
    store: { get: async () => Buffer.alloc(0) },
  };
  boss = createBoss(fx.auth.temp.url);
  await boss.start();
});
afterAll(async () => {
  await boss.stop({ graceful: false, timeout: 5000 });
  await fx.close();
});
beforeEach(async () => {
  resetAll();
  fx.auth.clock.now = new Date("2027-12-20T10:00:00.000Z");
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

async function scheduled(slug = "sync-stock") {
  const [p] = await fx.deps.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug,
      title: "Sync stock",
      description: "How stock stays in step.",
      date: "2027-12-20",
      body: "Hello.\n",
      authorName: "Test",
    })
    .returning();
  await schedulePost(deps, EDITOR, actorOf(EDITOR), p!.id, "2027-12-21T09:00");
  fx.auth.clock.now = new Date("2027-12-21T08:00:30.000Z");
  return p!.id;
}
const row = async (id: string) => (await postById(fx.deps.db, id))!;

describe("the blog publish jobs on pg-boss", () => {
  it("registers the sweep and publish queues and the one minute schedule, skips them without the GitHub App", async () => {
    const skipped: string[] = [];
    const none = await registerJobs(
      boss,
      { blog: null, timeZone: "Europe/Berlin", log: (l) => skipped.push(l) },
      blogPublishJobs(),
      {
        pollingIntervalSeconds: 1,
      },
    );
    expect(none).toEqual([]);
    expect(skipped.join("\n")).toContain("posts have no place yet");
  });

  it("the sweep finds the due post and the publish job commits draft: false", async () => {
    const ctx = { blog: deps, timeZone: "Europe/Berlin", log: () => {} };
    const names = await registerJobs(
      boss,
      ctx,
      blogPublishJobs({ retryLimit: 2, retryDelay: 1, retryBackoff: false }),
      { pollingIntervalSeconds: 1 },
    );
    expect(names).toEqual(["blog-publish-sweep", "blog-publish-post"]);
    const id = await scheduled();
    await boss.send(BLOG_PUBLISH_SWEEP);
    const done = await until(
      () => row(id),
      (r) => r.status === "visible",
    );
    expect(done.status).toBe("visible");
    expect(listFiles()[PATH]).toContain("draft: false");
  });

  it("with GitHub down it retries, then the post shows Failed to publish with the reason", async () => {
    const id = await scheduled();
    await mockControl(fx.mockUrl).fail({ service: "github", status: 503, times: 1000 });
    await boss.send(BLOG_PUBLISH_SWEEP);
    const failed = await until(
      () => row(id),
      (r) => r.status === "failed",
    );
    expect(failed.status).toBe("failed");
    expect(failed.lastError).toBeTruthy();
    expect(listFiles()[PATH]).toContain("draft: true");
  });

  it("after downtime a post 20 minutes late is published, one more than 6 hours late is Missed and not committed", async () => {
    const ctx = { blog: deps, timeZone: "Europe/Berlin", log: () => {} };
    await registerJobs(boss, ctx, blogPublishJobs({ retryLimit: 2, retryDelay: 1, retryBackoff: false }), {
      pollingIntervalSeconds: 1,
    });
    const late = await scheduled();
    fx.auth.clock.now = new Date("2027-12-21T08:20:00.000Z");
    await boss.send(BLOG_PUBLISH_SWEEP);
    expect(
      (
        await until(
          () => row(late),
          (r) => r.status === "visible",
        )
      ).status,
    ).toBe("visible");

    // Same post type again, this time the worker "was down" for 6 hours and a minute.
    await fx.deps.db.delete(posts);
    fx.auth.clock.now = new Date("2027-12-20T10:00:00.000Z");
    const missed = await scheduled("sync-more");
    fx.auth.clock.now = new Date("2027-12-21T14:01:00.000Z");
    await boss.send(BLOG_PUBLISH_SWEEP);
    const r = await until(
      () => row(missed),
      (x) => x.status === "failed",
    );
    expect(r.status).toBe("failed");
    expect(r.lastError).toMatch(/^Missed:/);
  }, 90_000);
});
