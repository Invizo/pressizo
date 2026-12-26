import { eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, postRevisions, posts, repoConnection, settings } from "@studio/core/db/schema";
import { FOLDERS_SITE, SINGLE_SITE } from "@studio/core/testing/site";
import { externalCommit } from "../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { saveFiles } from "./commit";
import { getAppsStatus, refreshApps } from "./discovery";
import { postInFolder, syncRepository } from "./import";
import {
  BLOG_REPO,
  connectSite,
  createGithubFixture,
  GUIDES_REPO,
  REGISTRY_SITE,
  REPO,
  TEST_ACTOR,
  type GithubFixture,
} from "./testing";

let fx: GithubFixture;
beforeAll(async () => {
  fx = await createGithubFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  for (const table of [postRevisions, posts, repoConnection, apps, settings]) await fx.deps.db.delete(table);
});

const sections = async () =>
  (await fx.deps.db.select().from(apps))
    .filter((a) => a.inSite)
    .map((a) => ({ slug: a.slug, name: a.name, blog: a.blogEnabled }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
const listed = async () =>
  (await fx.deps.db.select().from(posts).where(isNull(posts.deletedAt)))
    .map((p) => `${p.appSlug}/${p.slug} ${p.status}`)
    .sort();

describe("a single blog", () => {
  it("is one app with the site's name, switched on, with its posts", async () => {
    await connectSite(fx.deps, BLOG_REPO, SINGLE_SITE);
    const synced = await syncRepository(fx.deps, TEST_ACTOR);
    expect(synced).toMatchObject({ ok: true, imported: 2, appsError: null });
    expect(await sections()).toEqual([{ slug: "blog", name: "Example blog", blog: true }]);
    expect(await listed()).toEqual(["blog/first-harvest visible", "blog/winter-plan hidden"]);
    const [post] = await fx.deps.db.select().from(posts).where(eq(posts.slug, "first-harvest"));
    expect(post).toMatchObject({
      description: "What came out of the first bed.",
      date: "2026-05-01",
      cover: "/images/bed.png",
      tags: ["garden", "summer", "beds"],
    });
    expect(post!.frontMatter).toContain("layout: wide\n");
  });

  it("lists every file it did not read with the reason", async () => {
    await connectSite(fx.deps, BLOG_REPO, SINGLE_SITE);
    const synced = await syncRepository(fx.deps, TEST_ACTOR);
    const reasons = Object.fromEntries(
      (synced.ok ? synced.skipped : []).map((s) => [s.path.replace("content/posts/", ""), s.reason]),
    );
    expect(Object.keys(reasons).sort()).toEqual([
      "_index.md",
      "interactive.mdx",
      "old-format.md",
      "with-pictures",
    ]);
    expect(reasons["interactive.mdx"]).toMatch(/another kind of file/);
    expect(reasons["old-format.md"]).toMatch(/TOML/);
    expect(reasons["with-pictures"]).toMatch(/folder/);
  });
});

describe("sections that are folders", () => {
  it("are listed without a registry, switched off, and read with the site's own words", async () => {
    await connectSite(fx.deps, GUIDES_REPO, FOLDERS_SITE);
    expect(await syncRepository(fx.deps, TEST_ACTOR)).toMatchObject({
      ok: true,
      imported: 3,
      appsError: null,
    });
    expect(await sections()).toEqual([
      { slug: "guides", name: "guides", blog: false },
      { slug: "news", name: "news", blog: false },
    ]);
    expect(await listed()).toEqual([
      "guides/install visible",
      "guides/upgrade hidden",
      "news/spring-release visible",
    ]);
  });

  it("count only where their posts are, when those are one folder further down", async () => {
    await externalCommit({
      repository: GUIDES_REPO,
      files: { "texts/a/posts/one.md": "---\ntitle: One\ndate: 2026-01-01\n---\n", "texts/b/logo.txt": "x" },
    });
    await connectSite(fx.deps, GUIDES_REPO, { ...FOLDERS_SITE, postPath: "texts/{app}/posts/{slug}.md" });
    await syncRepository(fx.deps, TEST_ACTOR);
    expect((await sections()).map((s) => s.slug)).toEqual(["a"]);
    expect(await listed()).toEqual(["a/one visible"]);
  });

  it("keep the last list and say why when the folder is not there", async () => {
    await connectSite(fx.deps, GUIDES_REPO, { ...FOLDERS_SITE, postPath: "pages/{app}/{slug}.md" });
    expect(await refreshApps(fx.deps, TEST_ACTOR)).toMatchObject({ ok: false });
    expect((await getAppsStatus(fx.deps.db))!.error).toBe(
      "The folder pages was not found in the repository.",
    );
  });
});

describe("a repository without a setup", () => {
  it("reads nothing and writes nothing", async () => {
    await connectSite(fx.deps, BLOG_REPO, null);
    expect(await syncRepository(fx.deps, TEST_ACTOR)).toMatchObject({ ok: false, code: "site_not_set_up" });
    expect(await sections()).toEqual([]);
    expect(await listed()).toEqual([]);
    const saved = await saveFiles(fx.deps, {
      action: "Add",
      title: "T",
      app: "blog",
      coAuthor: { name: "O", email: "o@example.com" },
      files: [{ path: "content/posts/new.md", text: "x", expectedSha: null }],
    });
    expect(saved).toMatchObject({ ok: false, code: "site_not_set_up" });
  });
});

describe("the setup of a site in use changes", () => {
  it("reads files again that did not change, by the new names", async () => {
    await connectSite(fx.deps, BLOG_REPO, {
      ...SINGLE_SITE,
      fields: { ...SINGLE_SITE.fields, description: null, visibility: { field: "hide", visibleWhen: false } },
    });
    await syncRepository(fx.deps, TEST_ACTOR);
    expect(await listed()).toEqual(["blog/first-harvest visible", "blog/winter-plan visible"]);
    await connectSite(fx.deps, BLOG_REPO, SINGLE_SITE).catch(() => undefined);
    await syncRepository(fx.deps, TEST_ACTOR);
    expect(await listed()).toEqual(["blog/first-harvest visible", "blog/winter-plan visible"]);
    expect(await syncRepository(fx.deps, TEST_ACTOR, { readAgain: true })).toMatchObject({ updated: 2 });
    expect(await listed()).toEqual(["blog/first-harvest visible", "blog/winter-plan hidden"]);
  });

  it("takes posts of a section that is gone from the list, and leaves the ones never saved", async () => {
    await connectSite(fx.deps, REPO, REGISTRY_SITE);
    await externalCommit({
      files: {
        "src/content/blog/gridora/one.md":
          "---\ntitle: One\ndescription: D\ndate: 2026-01-01\ndraft: true\n---\n\nB\n",
        "content/posts/two.md": "---\ntitle: Two\ndate: 2026-01-01\n---\n\nB\n",
      },
    });
    await syncRepository(fx.deps, TEST_ACTOR);
    await fx.deps.db.insert(posts).values({ appSlug: "gridora", slug: "never-saved", date: "2026-01-02" });
    expect(await listed()).toEqual(["gridora/never-saved hidden", "gridora/one hidden"]);
    await fx.deps.db.update(settings).set({ value: SINGLE_SITE }).where(eq(settings.key, "site.profile"));
    expect(await syncRepository(fx.deps, TEST_ACTOR, { readAgain: true })).toMatchObject({ removed: 1 });
    expect(await listed()).toEqual(["blog/two visible", "gridora/never-saved hidden"]);
  });
});

describe("what a file in a blog folder is", () => {
  it.each([
    ["hello.md", "file", "slug"],
    ["2026-01-02-hello.md", "file", "slug"],
    ["Hello World.md", "file", "reason"],
    ["draft.markdown", "file", "reason"],
    ["photo.png", "file", null],
    [".gitkeep", "file", null],
    [".obsidian", "dir", null],
    ["hello", "dir", "reason"],
  ] as const)("%s", (name, type, kind) => {
    const found = postInFolder({ name, type });
    expect(found && Object.keys(found)[0]).toBe(kind);
  });
});
