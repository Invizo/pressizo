import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { saveDraft } from "@studio/core/blog/draft";
import { apps, media, postRevisions, posts, repoConnection } from "@studio/core/db/schema";
import { blogFileName } from "@studio/core/media/names";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { externalCommit, listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { connectRepository } from "../connection";
import { gitBlobSha } from "../commit";
import { createGithubFixture, MOCK_REPO, REGISTRY_SITE, TEST_ACTOR, type GithubFixture } from "../testing";
import { actorOf } from "./create";
import { serializePost } from "../frontmatter";
import { postFileOf, savePost, takeGithubVersion, type PostDeps } from "./save";

let fx: GithubFixture;
let deps: PostDeps;
let memberId = "";
const objects = new Map<string, Buffer>();
const session = (perms: string[]): GuardSession => ({
  member: { id: memberId, email: "writer@example.com", name: "Wren Writer", appScope: null },
  role: { id: "r", key: null, name: "R", permissions: perms },
});
const WRITER = session(["blog.view", "blog.write"]);
const EDITOR = session(["blog.view", "blog.write", "blog.publish"]);

beforeAll(async () => {
  fx = await createGithubFixture();
  memberId = await fx.auth.addMember("writer@example.com");
  WRITER.member.id = memberId;
  EDITOR.member.id = memberId;
  deps = {
    db: fx.deps.db,
    timeZone: "Europe/Berlin",
    github: fx.deps,
    store: { get: async (key) => objects.get(key)! },
  };
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  objects.clear();
  await fx.deps.db.delete(postRevisions);
  await fx.deps.db.delete(posts);
  await fx.deps.db.delete(media);
  await fx.deps.db.delete(repoConnection);
  await fx.deps.db.delete(apps);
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
      date: "2027-01-10",
      body: "Hello.\n",
      authorId: memberId,
      authorName: "Wren Writer",
      ...over,
    })
    .returning();
  return row!;
}
const fileTextOf = (...post: Parameters<typeof postFileOf>) =>
  serializePost(postFileOf(...post), REGISTRY_SITE);
const actor = () => actorOf(WRITER);
const PATH = "src/content/blog/gridora/sync-stock.md";

describe("checks before saving to GitHub", () => {
  it("blocks a 171 character description and says why; nothing is committed", async () => {
    const p = await newPost({ description: "x".repeat(171) });
    const res = await savePost(deps, WRITER, actor(), p.id);
    expect(res).toMatchObject({ ok: false, status: 422, code: "checks_failed" });
    expect("problems" in res && res.problems?.[0]?.message).toContain("171 characters");
    expect(listFiles()[PATH]).toBeUndefined();
  });

  it("blocks an image with empty alt text and names it", async () => {
    const p = await newPost({ body: "![](/blog/gridora/chart-aaaaaaaa.png)\n" });
    const res = await savePost(deps, WRITER, actor(), p.id);
    expect("problems" in res && res.problems?.map((x) => x.code)).toContain("alt_missing");
    expect("problems" in res && res.problems?.find((x) => x.code === "alt_missing")?.message).toContain(
      "chart-aaaaaaaa.png",
    );
  });

  it("blocks a duplicate slug within the app and suggests a free one", async () => {
    await newPost();
    const second = await newPost({ slug: "other-one", title: "Other" });
    await saveDraft(fx.deps.db, WRITER, second.id, { body: "x", fields: { slug: "sync-stock" } });
    const res = await savePost(deps, WRITER, actor(), second.id);
    expect("problems" in res && res.problems?.[0]).toMatchObject({
      code: "slug_taken",
      suggestion: "sync-stock-2",
    });
  });
});

describe("saving", () => {
  it("commits a new post as a draft with its uploaded image, co-authored by the member", async () => {
    const [m] = await fx.deps.db
      .insert(media)
      .values({
        appSlug: "gridora",
        storageKey: "k1",
        fileName: "Chart.png",
        mimeType: "image/png",
        sizeBytes: 10,
        description: "A chart",
      })
      .returning();
    objects.set("k1", Buffer.from([1, 2, 3, 4]));
    const src = `/blog/gridora/${blogFileName(m!)}`;
    const p = await newPost({ body: `Intro\n\n![A chart](${src})\n` });
    const res = await savePost(deps, WRITER, actor(), p.id);
    expect(res).toMatchObject({ ok: true, unchanged: false });
    const files = listFiles();
    expect(files[PATH]).toContain("draft: true");
    expect(files[PATH]).toContain(src);
    expect(Object.keys(files)).toContain(`public/blog/gridora/${blogFileName(m!)}`);
    const [row] = await fx.deps.db.select().from(posts).where(eq(posts.id, p.id));
    expect(row!.fileSha).toBe(gitBlobSha(files[PATH]!));
    expect(row!.draftBody).toBeNull();
    const revisions = await fx.deps.db.select().from(postRevisions).where(eq(postRevisions.postId, p.id));
    expect(revisions).toHaveLength(1);
  });

  it("saves the editor's autosave text, and studio-only fields stay out of the file", async () => {
    const p = await newPost();
    await saveDraft(fx.deps.db, WRITER, p.id, {
      body: "Draft text\n",
      fields: {
        seoTitle: "Search title",
        tags: ["stock"],
        canonicalUrl: "https://example.com/x",
        focusKeyword: " stock levels ",
      },
    });
    expect(await savePost(deps, WRITER, actor(), p.id)).toMatchObject({ ok: true });
    expect(listFiles()[PATH]).toContain("Draft text");
    expect(listFiles()[PATH]).not.toContain("Search title");
    const [row] = await fx.deps.db.select().from(posts).where(eq(posts.id, p.id));
    expect(row).toMatchObject({ seoTitle: "Search title", tags: ["stock"], body: "Draft text\n" });
    expect(listFiles()[PATH]).not.toContain("stock levels");
    expect(row!.focusKeyword).toBe("stock levels");
    await saveDraft(fx.deps.db, WRITER, p.id, { body: "Draft text\n", fields: { focusKeyword: "orders" } });
    expect(await savePost(deps, WRITER, actor(), p.id)).toMatchObject({ ok: true, unchanged: false });
  });

  it("keeps the schema markup and the table of contents beside the file, and refuses markup that is broken", async () => {
    const p = await newPost();
    const save = async (fields: object) => {
      await saveDraft(fx.deps.db, WRITER, p.id, { body: "Text\n", fields });
      return savePost(deps, WRITER, actor(), p.id);
    };
    await save({});
    const file = listFiles()[PATH];
    const schemaMarkup = '{"@context":"https://schema.org","@type":"FAQPage"}';
    expect(await save({ schemaMarkup })).toMatchObject({ ok: true, unchanged: false });
    expect(await save({ showContents: true })).toMatchObject({ ok: true, unchanged: false });
    expect(await save({})).toMatchObject({ ok: true, unchanged: true });
    expect(listFiles()[PATH]).toBe(file);
    const [row] = await fx.deps.db.select().from(posts).where(eq(posts.id, p.id));
    expect(row).toMatchObject({ schemaMarkup, showContents: true });
    expect(await save({ schemaMarkup: "{" })).toMatchObject({
      ok: false,
      status: 422,
      problems: [{ code: "schema_invalid" }],
    });
  });

  it("an edit made in the visual editor changes the body only; the front matter keeps the same six site fields", async () => {
    const p = await newPost();
    await saveDraft(fx.deps.db, WRITER, p.id, {
      body: "Hello.\n",
      fields: { seoTitle: "Search title", tags: ["stock"], canonicalUrl: "https://example.com/x" },
    });
    await savePost(deps, WRITER, actor(), p.id);
    const first = listFiles()[PATH]!;
    const split = (text: string) => {
      const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)!;
      return { front: m[1]!, body: m[2]! };
    };
    const editorMarkdown =
      "## A section\n\nSome **bold** and _italic_ words with [a link](https://example.com).\n\n- one\n- two\n";
    await saveDraft(fx.deps.db, WRITER, p.id, { body: editorMarkdown, fields: {} });
    expect(await savePost(deps, WRITER, actor(), p.id)).toMatchObject({ ok: true, unchanged: false });
    const second = listFiles()[PATH]!;
    expect(split(second).front).toBe(split(first).front);
    expect(split(second).body.trim()).toBe(editorMarkdown.trim());
    const keys = split(second)
      .front.split("\n")
      .filter((l) => /^[A-Za-z]+:/.test(l))
      .map((l) => l.split(":")[0]);
    expect(
      keys.every((k) => ["title", "description", "date", "draft", "cover", "coverAlt"].includes(k!)),
    ).toBe(true);
    expect(second).not.toContain("Search title");
    expect(second).not.toContain("canonical");
  });

  it("moves the file in the same commit when the slug changes", async () => {
    const p = await newPost();
    await savePost(deps, WRITER, actor(), p.id);
    await saveDraft(fx.deps.db, WRITER, p.id, { body: "Hello.\n", fields: { slug: "stock-sync" } });
    expect(await savePost(deps, WRITER, actor(), p.id)).toMatchObject({ ok: true });
    expect(listFiles()[PATH]).toBeUndefined();
    expect(listFiles()["src/content/blog/gridora/stock-sync.md"]).toBeDefined();
  });

  it("a Writer cannot change a post that is already visible; an Editor can", async () => {
    const p = await newPost({ status: "visible" });
    expect(await savePost(deps, WRITER, actor(), p.id)).toMatchObject({ ok: false, status: 403 });
    expect(await savePost(deps, EDITOR, actorOf(EDITOR), p.id)).toMatchObject({ ok: true });
    expect(listFiles()[PATH]).toContain("draft: false");
  });

  it("answers 404 for a post outside the member's apps", async () => {
    const p = await newPost();
    const scoped: GuardSession = { ...WRITER, member: { ...WRITER.member, appScope: ["other"] } };
    expect(await savePost(deps, scoped, actor(), p.id)).toMatchObject({ ok: false, status: 404 });
  });
});

describe("conflicts", () => {
  it("keeps the member's text and returns both versions when GitHub changed the file", async () => {
    const p = await newPost();
    await savePost(deps, WRITER, actor(), p.id);
    const theirs = fileTextOf(
      {
        title: "Sync stock",
        slug: "sync-stock",
        description: "Edited elsewhere.",
        date: "2027-01-10",
        cover: "",
        coverAlt: "",
        seoTitle: "",
        canonicalUrl: "",
        focusKeyword: "",
        schemaMarkup: "",
        showContents: false,
        tags: [],
        category: "",
        sites: [],
      },
      "Their body\n",
      "hidden",
    );
    await externalCommit({
      files: { [PATH]: theirs },
      message: "Edit elsewhere",
      author: { name: "Other", email: "other@example.com" },
    });
    await saveDraft(fx.deps.db, WRITER, p.id, { body: "My body\n", fields: {} });
    const res = await savePost(deps, WRITER, actor(), p.id);
    expect(res).toMatchObject({ ok: false, status: 409, code: "conflict" });
    if (!("conflict" in res) || !res.conflict) throw new Error("no conflict");
    expect(res.conflict.theirs?.text).toContain("Their body");
    expect(res.conflict.mine).toContain("My body");
    const [row] = await fx.deps.db.select().from(posts).where(eq(posts.id, p.id));
    expect(row!.draftBody).toBe("My body\n");
    expect(listFiles()[PATH]).toContain("Their body");

    const kept = await savePost(deps, WRITER, actor(), p.id, {
      overwrite: { theirsSha: res.conflict.theirs!.sha },
    });
    expect(kept).toMatchObject({ ok: true });
    expect(listFiles()[PATH]).toContain("My body");
  });

  it("can take GitHub's version instead, dropping the draft", async () => {
    const p = await newPost();
    await savePost(deps, WRITER, actor(), p.id);
    const theirs = fileTextOf(
      {
        title: "Their title",
        slug: "sync-stock",
        description: "Edited elsewhere.",
        date: "2027-01-10",
        cover: "",
        coverAlt: "",
        seoTitle: "",
        canonicalUrl: "",
        focusKeyword: "",
        schemaMarkup: "",
        showContents: false,
        tags: [],
        category: "",
        sites: [],
      },
      "Their body\n",
      "hidden",
    );
    await externalCommit({
      files: { [PATH]: theirs },
      message: "Edit elsewhere",
      author: { name: "Other", email: "other@example.com" },
    });
    await saveDraft(fx.deps.db, WRITER, p.id, { body: "My body\n", fields: {} });
    expect(await takeGithubVersion(deps, WRITER, actor(), p.id)).toMatchObject({ ok: true });
    const [row] = await fx.deps.db.select().from(posts).where(eq(posts.id, p.id));
    expect(row).toMatchObject({
      title: "Their title",
      body: "Their body\n",
      draftBody: null,
      fileSha: gitBlobSha(theirs),
    });
  });
});

describe("the updated date of a published post", () => {
  const dates = async (id: string) => {
    const [row] = await fx.deps.db.select().from(posts).where(eq(posts.id, id));
    return { date: row!.date, updated: row!.contentUpdatedAt };
  };
  const edit = async (id: string, body: string, options: Parameters<typeof savePost>[4] = {}) => {
    await saveDraft(fx.deps.db, EDITOR, id, { body, fields: {} });
    expect(await savePost(deps, EDITOR, actor(), id, options)).toMatchObject({ ok: true });
  };

  it("comes with a changed text, stays for a minor edit and an unchanged save, and leaves the date alone", async () => {
    const p = await newPost();
    await edit(p.id, "Rewritten draft.\n");
    await savePost(deps, EDITOR, actor(), p.id, { statusForFile: "visible", also: { status: "visible" } });
    expect(await dates(p.id)).toEqual({ date: "2027-01-10", updated: null });

    await edit(p.id, "Rewriten text.\n", { minorEdit: true });
    await edit(p.id, "Rewriten text.\n");
    expect((await dates(p.id)).updated).toBeNull();

    await edit(p.id, "Rewritten text.\n");
    const first = await dates(p.id);
    expect(first).toEqual({ date: "2027-01-10", updated: expect.any(Date) });

    await edit(p.id, "Rewritten text!\n", { minorEdit: true });
    await savePost(deps, EDITOR, actor(), p.id, { statusForFile: "hidden", also: { status: "hidden" } });
    expect(await dates(p.id)).toEqual(first);
  });

  it("comes with GitHub's version when that says something else", async () => {
    const p = await newPost({ status: "visible" });
    await savePost(deps, EDITOR, actor(), p.id);
    await takeGithubVersion(deps, EDITOR, actor(), p.id);
    expect((await dates(p.id)).updated).toBeNull();
    await externalCommit({ files: { [PATH]: listFiles()[PATH]!.replace("Hello.", "Hello from GitHub.") } });
    expect(await takeGithubVersion(deps, EDITOR, actor(), p.id)).toEqual({ ok: true });
    expect((await dates(p.id)).updated).toBeInstanceOf(Date);
  });
});
