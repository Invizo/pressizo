import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveDraft } from "@studio/core/blog/draft";
import { apps, media, postRevisions, posts, repoConnection } from "@studio/core/db/schema";
import { blogFileName } from "@studio/core/media/names";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { SINGLE_SITE } from "@studio/core/testing/site";
import { externalCommit, listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { syncRepository } from "../import";
import { BLOG_REPO, connectSite, createGithubFixture, TEST_ACTOR, type GithubFixture } from "../testing";
import { actorOf, createPost } from "./create";
import { deletePost, loadHistory, restoreDeleted, restoreVersion } from "./history";
import { savePost, takeGithubVersion, type PostDeps } from "./save";
import { makeHidden, makeVisible } from "./visibility";

/** A blog of somebody else: its posts hold fields, comments and images the Studio knows nothing about. */
let fx: GithubFixture;
let deps: PostDeps;
const OWNER: GuardSession = {
  member: { id: "", email: "blogger@example.com", name: "Olive Owner", appScope: null },
  role: {
    id: "r",
    key: null,
    name: "R",
    permissions: ["blog.view", "blog.write", "blog.publish", "blog.delete"],
  },
};
const actor = () => actorOf(OWNER);
const PATH = "content/posts/first-harvest.md";
const file = (path = PATH) => listFiles("main", BLOG_REPO)[path];
const post = async (slug = "first-harvest") =>
  (await fx.deps.db.select().from(posts).where(eq(posts.slug, slug)))[0]!;
const onGithub = (text: string) => externalCommit({ files: { [PATH]: text }, repository: BLOG_REPO });

/** Lines that are only in the old file, and only in the new one. */
const difference = (before: string, after: string) => {
  const [a, b] = [before.split("\n"), after.split("\n")];
  return { gone: a.filter((l) => !b.includes(l)), added: b.filter((l) => !a.includes(l)) };
};

async function edit(slug: string, fields: Record<string, unknown>, body?: string) {
  const row = await post(slug);
  await saveDraft(fx.deps.db, OWNER, row.id, { body: body ?? row.body, fields });
  return savePost(deps, OWNER, actor(), row.id);
}

beforeAll(async () => {
  fx = await createGithubFixture();
  OWNER.member.id = await fx.auth.addMember("blogger@example.com");
  deps = {
    db: fx.deps.db,
    timeZone: "Europe/Berlin",
    github: fx.deps,
    store: { get: async () => Buffer.from([1, 2, 3]) },
  };
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  for (const table of [postRevisions, posts, media, repoConnection, apps]) await fx.deps.db.delete(table);
  await connectSite(fx.deps, BLOG_REPO, SINGLE_SITE);
  expect(await syncRepository(fx.deps, TEST_ACTOR)).toMatchObject({ ok: true, imported: 2 });
});

describe("saving a post of a site that keeps its own fields", () => {
  it("changes the title line and nothing else", async () => {
    const before = file()!;
    expect(await edit("first-harvest", { title: "First harvest, day two" })).toMatchObject({ ok: true });
    expect(difference(before, file()!)).toEqual({
      gone: ["title: 'First harvest' # shown on the front page"],
      added: ["title: 'First harvest, day two' # shown on the front page"],
    });
  });

  it("commits nothing when nothing changed", async () => {
    expect(await edit("first-harvest", {})).toMatchObject({ ok: true, unchanged: true, commitSha: null });
  });

  it("saves a corrected word although the post's images are not in the library, and uploads none", async () => {
    const before = file()!;
    const row = await post();
    const saved = await edit("first-harvest", {}, row.body.replace("done", "finished"));
    expect(saved).toMatchObject({ ok: true });
    expect(difference(before, file()!)).toEqual({
      gone: ["The first bed is done."],
      added: ["The first bed is finished."],
    });
    expect(file("static/images/chart.png")).toBe("not a real picture");
  });

  it("stops at a new image that is not in the library and names only that one", async () => {
    const row = await post();
    const saved = await edit("first-harvest", {}, `${row.body}\n![New](/images/new.png)\n`);
    expect(saved).toMatchObject({ ok: false, code: "checks_failed" });
    expect(!saved.ok && saved.problems?.map((p) => p.src)).toEqual(["/images/new.png"]);
  });

  it("puts a library image into the site's own image folder", async () => {
    const [row] = await fx.deps.db
      .insert(media)
      .values({
        appSlug: "blog",
        storageKey: "k/leaf",
        fileName: "leaf.png",
        mimeType: "image/png",
        sizeBytes: 3,
        description: "A leaf",
      })
      .returning();
    const name = blogFileName(row!);
    const saved = await edit("winter-plan", { cover: `/images/${name}`, coverAlt: "A leaf" });
    expect(saved).toMatchObject({ ok: true });
    expect(file(`static/images/${name}`)).toBeDefined();
    expect(file("content/posts/winter-plan.md")).toContain(
      `cover:\n  image: /images/${name}\n  alt: A leaf\n`,
    );
  });

  it("writes tags where the site has them and keeps them out of the Studio only list", async () => {
    await edit("first-harvest", { tags: ["garden", "autumn"] });
    expect(file()).toContain("tags: [garden, autumn]\n");
    await edit("first-harvest", { seoTitle: "Only here" });
    expect(file()).not.toContain("Only here");
  });

  it("hides and shows a post with one line, and says which", async () => {
    const before = file()!;
    const row = await post();
    const hidden = await makeHidden(deps, OWNER, actor(), row.id);
    expect(hidden).toMatchObject({ ok: true });
    expect(hidden.ok && hidden.message).toBe(
      "Switched to draft. The file now says draft: true. It leaves blog.example.com after the next site deploy.",
    );
    expect(difference(before, file()!)).toEqual({ gone: [], added: ["draft: true"] });
    expect(await makeVisible(deps, OWNER, actor(), row.id)).toMatchObject({ ok: true });
    expect(difference(before, file()!)).toEqual({ gone: [], added: ["draft: false"] });
  });

  it("starts a new post with the site's names", async () => {
    const made = await createPost(deps, OWNER, actor(), {
      app: "blog",
      title: "New bed",
      date: "2026-08-01",
    });
    if (!made.ok) throw new Error(made.message);
    expect(await savePost(deps, OWNER, actor(), made.id)).toMatchObject({ ok: true });
    expect(file("content/posts/new-bed.md")).toBe(
      "---\ntitle: New bed\ndate: 2026-08-01\ndraft: true\n---\n\n",
    );
  });

  it("reads the file once for a post from before the Studio kept its frontmatter", async () => {
    await fx.deps.db.update(posts).set({ frontMatter: null });
    const before = file()!;
    await edit("first-harvest", { title: "Again" });
    expect(difference(before, file()!).gone).toHaveLength(1);
    expect(file()).toContain("layout: wide\n");
  });

  it("stops with a reason instead of writing a file it cannot change safely", async () => {
    const odd = "---\ntitle: &t Odd\ndate: 2026-05-01\nmenu: *t\n---\n\nText.\n";
    await onGithub(odd);
    await syncRepository(fx.deps, TEST_ACTOR);
    const saved = await edit("first-harvest", { title: "Changed" });
    expect(saved).toMatchObject({ ok: false, status: 422, code: "file_unusual" });
    expect(file()).toBe(odd);
  });
});

describe("somebody else changes the file on GitHub", () => {
  it("keeps a field that was added there, after the Studio read it", async () => {
    await onGithub(file()!.replace("author: sam", "author: sam\neditor: kim"));
    await syncRepository(fx.deps, TEST_ACTOR);
    await edit("first-harvest", { title: "Later" });
    expect(file()).toContain("author: sam\neditor: kim\n");
  });

  it("keeps it too when the member writes their text over the version on GitHub", async () => {
    await onGithub(file()!.replace("author: sam", "author: sam\neditor: kim").replace("More", "Much more"));
    const row = await post();
    await saveDraft(fx.deps.db, OWNER, row.id, { body: "My text.\n", fields: { title: "Mine" } });
    const stopped = await savePost(deps, OWNER, actor(), row.id);
    if (stopped.ok || !stopped.conflict) throw new Error("no conflict");
    const theirsSha = stopped.conflict.theirs!.sha;
    expect(await savePost(deps, OWNER, actor(), row.id, { overwrite: { theirsSha } })).toMatchObject({
      ok: true,
    });
    expect(file()).toContain("editor: kim\n");
    expect(file()).toContain("title: 'Mine' # shown on the front page\n");
    expect(file()).toContain("My text.\n");
  });

  it("takes their version with its tags and fields", async () => {
    await onGithub(
      file()!.replace('[garden, "summer",beds]', "[roof]").replace("layout: wide", "layout: slim"),
    );
    const row = await post();
    expect(await takeGithubVersion(deps, OWNER, actor(), row.id)).toMatchObject({ ok: true });
    expect(await post()).toMatchObject({
      tags: ["roof"],
      frontMatter: expect.stringContaining("layout: slim"),
    });
  });
});

describe("history of such a post", () => {
  it("restores a version word for word and goes on from it", async () => {
    const first = file()!;
    await edit("first-harvest", { title: "Second" });
    const row = await post();
    const history = await loadHistory(deps, OWNER, row.id);
    if (!history.ok) throw new Error(history.message);
    const oldest = history.revisions.at(-1)!;
    expect(await restoreVersion(deps, OWNER, actor(), row.id, oldest.sha)).toMatchObject({ ok: true });
    expect(file()).toBe(first);
    await edit("first-harvest", { title: "Third" });
    expect(difference(first, file()!).gone).toHaveLength(1);
  });

  it("brings a deleted post back as it was", async () => {
    const first = file()!;
    const row = await post();
    expect(await deletePost(deps, OWNER, actor(), row.id, "DELETE")).toMatchObject({ ok: true });
    expect(file()).toBeUndefined();
    expect(await restoreDeleted(deps, OWNER, actor(), row.id)).toMatchObject({ ok: true });
    expect(file()).toBe(first);
  });
});
