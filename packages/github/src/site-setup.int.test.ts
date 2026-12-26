import { eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, postRevisions, posts, repoConnection, settings } from "@studio/core/db/schema";
import { getSiteProfile } from "@studio/core/site/store";
import { SINGLE_SITE } from "@studio/core/testing/site";
import { listFiles } from "../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { saveSiteSetup } from "./site-setup";
import { BLOG_REPO, connectSite, createGithubFixture, TEST_ACTOR, type GithubFixture } from "./testing";

let fx: GithubFixture;
beforeAll(async () => {
  fx = await createGithubFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  for (const table of [postRevisions, posts, repoConnection, apps, settings]) await fx.deps.db.delete(table);
});

const save = (input: unknown) => saveSiteSetup(fx.deps, TEST_ACTOR, input);
const listed = async () =>
  (await fx.deps.db.select().from(posts).where(isNull(posts.deletedAt))).map((p) => p.slug).sort();
const changes = async () =>
  (await fx.deps.db.select().from(activityLog).where(eq(activityLog.action, "site.setup_changed"))).length;

describe("saving the setup of the site", () => {
  it("stores it, reads the posts, writes the change to the log and nothing to the repository", async () => {
    await connectSite(fx.deps, BLOG_REPO, null);
    const files = listFiles("main", BLOG_REPO);
    const before = await changes();
    expect(await save(SINGLE_SITE)).toMatchObject({ ok: true, synced: { ok: true, imported: 2 } });
    expect(await getSiteProfile(fx.deps.db, "")).toEqual(SINGLE_SITE);
    expect(await listed()).toEqual(["first-harvest", "winter-plan"]);
    expect(await changes()).toBe(before + 1);
    expect(listFiles("main", BLOG_REPO)).toEqual(files);
  });

  it("refuses a path outside the repository with the field, and stores nothing", async () => {
    await connectSite(fx.deps, BLOG_REPO, null);
    const refused = await save({ ...SINGLE_SITE, postPath: "../secrets/{slug}.md" });
    expect(refused).toMatchObject({ ok: false, status: 422, problems: [{ field: "postPath" }] });
    expect(await getSiteProfile(fx.deps.db, "")).toBeNull();
  });

  it("needs a connected repository", async () => {
    expect(await save(SINGLE_SITE)).toMatchObject({ ok: false, code: "not_connected" });
    expect(await getSiteProfile(fx.deps.db, "")).toBeNull();
  });

  it("lets the posts of the old folder leave the list and keeps their files", async () => {
    await connectSite(fx.deps, BLOG_REPO, null);
    await save(SINGLE_SITE);
    const files = listFiles("main", BLOG_REPO);
    const moved = await save({ ...SINGLE_SITE, postPath: "content/other/{slug}.md" });
    expect(moved).toMatchObject({ ok: true, synced: { ok: true, removed: 2 } });
    expect(await listed()).toEqual([]);
    expect(listFiles("main", BLOG_REPO)).toEqual(files);
  });

  it.each([
    ["holds unsaved text", { draftBody: "Not saved yet" }],
    ["waits for review", { status: "in_review" as const }],
    ["is scheduled", { status: "scheduled" as const }],
  ])("is refused while a post on GitHub %s, and names it", async (_, change) => {
    await connectSite(fx.deps, BLOG_REPO, null);
    await save(SINGLE_SITE);
    const before = await changes();
    await fx.deps.db.update(posts).set(change).where(eq(posts.slug, "winter-plan"));
    const refused = await save({ ...SINGLE_SITE, postPath: "content/other/{slug}.md" });
    expect(refused).toMatchObject({ ok: false, status: 409, posts: [{ app: "blog" }] });
    expect("posts" in refused && refused.posts).toHaveLength(1);
    expect(await getSiteProfile(fx.deps.db, "")).toEqual(SINGLE_SITE);
    expect(await listed()).toEqual(["first-harvest", "winter-plan"]);
    expect(await changes()).toBe(before);
  });

  it("is not held up by a new draft that was never on GitHub, and leaves it alone", async () => {
    await connectSite(fx.deps, BLOG_REPO, SINGLE_SITE);
    await fx.deps.db.insert(apps).values({ slug: "blog", name: "Blog", inSite: true, blogEnabled: true });
    await fx.deps.db
      .insert(posts)
      .values({ appSlug: "blog", slug: "idea", date: "2026-12-01", draftBody: "An idea" });
    expect(await save(SINGLE_SITE)).toMatchObject({ ok: true });
    expect(await listed()).toContain("idea");
  });
});
