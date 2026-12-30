import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, postRevisions, posts, repoConnection } from "@studio/core/db/schema";
import { externalCommit } from "../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { connectRepository } from "./connection";
import { gitBlobSha, saveFiles } from "./commit";
import { serializePost as serialize, type PostFile } from "./frontmatter";
import { getImportStatus, syncRepository } from "./import";
import { signWebhookBody } from "./webhook";
import { handleWebhook } from "./webhook-handler";
import {
  createGithubFixture,
  MOCK_REPO,
  TEST_ACTOR,
  TEST_WEBHOOK_SECRET,
  type GithubFixture,
} from "./testing";
import { REGISTRY_SITE } from "@studio/core/testing/site";

const serializePost = (post: PostFile) => serialize(post, REGISTRY_SITE);

let fx: GithubFixture;
beforeAll(async () => {
  fx = await createGithubFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.deps.db.delete(postRevisions);
  await fx.deps.db.delete(posts);
  await fx.deps.db.delete(repoConnection);
  await fx.deps.db.delete(apps);
  await connectRepository(fx.deps, TEST_ACTOR, {
    installationId: "1001",
    repository: MOCK_REPO,
    branch: "main",
  });
});

const PATH = "src/content/blog/gridora/written-in-pages-cms.md";
const pagesCms = `---
title: "Written in Pages CMS"
description: Saved by someone who never opened the Studio.
date: 2026-11-12T09:30:00.000Z
draft: true
cover: ""
coverAlt: ""
---

Body from GitHub.
`;
const rows = () => fx.deps.db.select().from(posts).where(isNull(posts.deletedAt));

describe("import existing posts", () => {
  it("shows a post created directly in the repository with title, date and visibility", async () => {
    await externalCommit({
      files: { [PATH]: pagesCms },
      message: "Add post",
      author: { name: "Pages Writer", email: "pages@example.com" },
    });
    const result = await syncRepository(fx.deps, TEST_ACTOR);
    expect(result).toMatchObject({ ok: true });
    const [post] = await rows();
    expect(post).toMatchObject({
      appSlug: "gridora",
      slug: "written-in-pages-cms",
      title: "Written in Pages CMS",
      date: "2026-11-12",
      status: "hidden",
      body: "Body from GitHub.\n",
      authorName: "Pages Writer",
      fileSha: gitBlobSha(pagesCms),
      authorId: null,
    });
    expect(post!.lastCommitSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it("imports a published post as visible and caches its history", async () => {
    await externalCommit({
      files: { [PATH]: pagesCms.replace("draft: true", "draft: false") },
      message: "Publish",
    });
    await externalCommit({
      files: { [PATH]: pagesCms.replace("draft: true", "draft: false") + "\nMore.\n" },
      message: "Edit",
    });
    await syncRepository(fx.deps, TEST_ACTOR);
    const [post] = await rows();
    expect(post!.status).toBe("visible");
    const revisions = await fx.deps.db.select().from(postRevisions).where(eq(postRevisions.postId, post!.id));
    expect(revisions.map((r) => r.message).sort()).toEqual(["Edit", "Publish"]);
    expect(revisions[0]!.authorName).toBe("Mock Editor");
  });

  it("imports on every sync from a push webhook, and keeps Studio-only fields when the file changes", async () => {
    await externalCommit({ files: { [PATH]: pagesCms } });
    await syncRepository(fx.deps, TEST_ACTOR);
    await fx.deps.db
      .update(posts)
      .set({ seoTitle: "Studio SEO title", tags: ["a"] })
      .where(eq(posts.slug, "written-in-pages-cms"));
    await externalCommit({ files: { [PATH]: pagesCms.replace("Body from GitHub.", "Changed on GitHub.") } });
    const body = JSON.stringify({
      ref: "refs/heads/main",
      repository: { full_name: MOCK_REPO },
      installation: { id: 1001 },
    });
    const outcome = await handleWebhook(fx.deps, {
      event: "push",
      rawBody: body,
      signature: signWebhookBody(TEST_WEBHOOK_SECRET, body),
    });
    expect(outcome).toMatchObject({ status: 200, refresh: true });
    await syncRepository(fx.deps, null);
    const [post] = await rows();
    expect(post).toMatchObject({ body: "Changed on GitHub.\n", seoTitle: "Studio SEO title", tags: ["a"] });
  });

  it("gives a published post an updated date when its text changed on GitHub, not for its first publish", async () => {
    const out = pagesCms.replace("draft: true", "draft: false");
    for (const text of [pagesCms, out]) {
      await externalCommit({ files: { [PATH]: text } });
      await syncRepository(fx.deps, TEST_ACTOR);
      expect((await rows())[0]!.contentUpdatedAt).toBeNull();
    }
    await externalCommit({ files: { [PATH]: out.replace("Body from GitHub.", "Changed on GitHub.") } });
    await syncRepository(fx.deps, TEST_ACTOR);
    expect((await rows())[0]!.contentUpdatedAt).toBeInstanceOf(Date);
  });

  it("does not touch a post whose file did not change, nor its unsaved editor text", async () => {
    await externalCommit({ files: { [PATH]: pagesCms } });
    await syncRepository(fx.deps, TEST_ACTOR);
    await fx.deps.db
      .update(posts)
      .set({ draftBody: "Unsaved words" })
      .where(eq(posts.slug, "written-in-pages-cms"));
    await syncRepository(fx.deps, TEST_ACTOR);
    const [post] = await rows();
    expect(post!.draftBody).toBe("Unsaved words");
    expect(await fx.deps.db.select().from(postRevisions)).toHaveLength(1);
  });

  it("keeps a scheduled or in review post's status when the file is still a draft, but follows a publish on GitHub", async () => {
    await externalCommit({ files: { [PATH]: pagesCms } });
    await syncRepository(fx.deps, TEST_ACTOR);
    await fx.deps.db.update(posts).set({ status: "scheduled" }).where(eq(posts.slug, "written-in-pages-cms"));
    await externalCommit({ files: { [PATH]: pagesCms.replace("Body from GitHub.", "Edited.") } });
    await syncRepository(fx.deps, TEST_ACTOR);
    expect((await rows())[0]!.status).toBe("scheduled");
    await externalCommit({ files: { [PATH]: pagesCms.replace("draft: true", "draft: false") } });
    await syncRepository(fx.deps, TEST_ACTOR);
    expect((await rows())[0]!.status).toBe("visible");
  });

  it("removes a post deleted on GitHub from the list but keeps one that was never saved there", async () => {
    await externalCommit({ files: { [PATH]: pagesCms } });
    await syncRepository(fx.deps, TEST_ACTOR);
    await fx.deps.db
      .insert(posts)
      .values({ appSlug: "gridora", slug: "local-only", date: "2027-01-01", title: "Local" });
    await externalCommit({ files: { [PATH]: null } });
    await syncRepository(fx.deps, TEST_ACTOR);
    expect((await rows()).map((p) => p.slug)).toEqual(["local-only"]);
  });

  it("skips a file it cannot read, says which and why, and still imports the rest", async () => {
    await externalCommit({
      files: {
        [PATH]: pagesCms,
        "src/content/blog/gridora/broken.md": "no frontmatter here\n",
        "src/content/blog/gridora/notes.txt": "not a post",
      },
    });
    const result = await syncRepository(fx.deps, TEST_ACTOR);
    expect(result.ok && result.imported).toBe(1);
    expect((await rows()).map((p) => p.slug)).toEqual(["written-in-pages-cms"]);
    const status = await getImportStatus(fx.deps.db);
    expect(status!.skipped).toEqual([
      { path: "src/content/blog/gridora/broken.md", reason: expect.stringMatching(/frontmatter/i) },
    ]);
  });

  it("a post the Studio saved is not imported twice and a later GitHub edit updates it", async () => {
    const text = serializePost({
      title: "Studio post",
      description: "From the Studio.",
      date: "2027-01-10",
      draft: true,
      body: "x\n",
    });
    const path = "src/content/blog/gridora/studio-post.md";
    const saved = await saveFiles(fx.deps, {
      action: "Add",
      title: "Studio post",
      app: "gridora",
      coAuthor: { name: "Writer", email: "writer@example.com" },
      files: [{ path, text, expectedSha: null }],
    });
    expect(saved.ok).toBe(true);
    await syncRepository(fx.deps, TEST_ACTOR);
    await syncRepository(fx.deps, TEST_ACTOR);
    const found = await fx.deps.db
      .select()
      .from(posts)
      .where(and(eq(posts.slug, "studio-post"), isNull(posts.deletedAt)));
    expect(found).toHaveLength(1);
    expect(found[0]!.title).toBe("Studio post");
  });
});
