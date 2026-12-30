import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, media, postRevisions, posts, repoConnection } from "@studio/core/db/schema";
import { saveDraft } from "@studio/core/blog/draft";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { mockControl } from "../../../../tools/mock-servers/src/client";
import { externalCommit, listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { connectRepository } from "../connection";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "../testing";
import { actorOf } from "./create";
import {
  deletePost,
  listDeleted,
  loadHistory,
  messageForPeople,
  readVersion,
  restoreDeleted,
  restoreVersion,
} from "./history";
import { savePost, type PostDeps } from "./save";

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
  EDITOR = session(fx.auth.ownerId, "owner@example.com", [
    "blog.view",
    "blog.write",
    "blog.publish",
    "blog.delete",
  ]);
  deps = {
    db: fx.deps.db,
    timeZone: "Europe/Berlin",
    github: fx.deps,
    store: { get: async () => Buffer.alloc(0) },
  };
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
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

/** A post saved three times: body "one", "two", "three". */
async function threeVersions() {
  const [p] = await fx.deps.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "sync-stock",
      title: "Sync stock",
      description: "How stock stays in step.",
      date: "2027-01-10",
      body: "one\n",
      authorId: writerId,
      authorName: "Test Member",
    })
    .returning();
  const id = p!.id;
  for (const body of ["one\n", "two\n", "three\n"]) {
    await saveDraft(fx.deps.db, WRITER, id, { body, fields: {} });
    const res = await savePost(deps, WRITER, actorOf(WRITER), id);
    expect(res.ok).toBe(true);
  }
  return id;
}
const get = async (id: string) => (await fx.deps.db.select().from(posts).where(eq(posts.id, id)))[0]!;

describe("history, diff and restore", () => {
  it("lists the file's commits newest first with the author, and marks the current one", async () => {
    const id = await threeVersions();
    const h = await loadHistory(deps, WRITER, id);
    expect(h.ok).toBe(true);
    if (!h.ok) return;
    expect(h.revisions).toHaveLength(3);
    expect(h.revisions[0]!.current).toBe(true);
    expect(h.revisions[0]!.message).toContain('Update post "Sync stock" (gridora)');
    expect(h.revisions[0]!.authorName).toBeTruthy();
    expect(h.stale).toBe(false);
  });

  it("serves the cached history, marked stale, when GitHub does not answer", async () => {
    const id = await threeVersions();
    await loadHistory(deps, WRITER, id);
    await mockControl(fx.mockUrl).fail({ service: "github", status: 503, times: 100 });
    const h = await loadHistory(deps, WRITER, id);
    expect(h).toMatchObject({ ok: true, stale: true });
    expect(h.ok && h.revisions.length).toBe(3);
  });

  it("reads an older version next to the current one, and refuses a commit that is not in this file's history", async () => {
    const id = await threeVersions();
    const h = await loadHistory(deps, WRITER, id);
    if (!h.ok) throw new Error("no history");
    const oldest = h.revisions.at(-1)!;
    const v = await readVersion(deps, WRITER, id, oldest.sha);
    expect(v).toMatchObject({ ok: true });
    if (v.ok) {
      expect(v.text).toContain("one");
      expect(v.currentText).toContain("three");
    }
    expect(await readVersion(deps, WRITER, id, "deadbeefdeadbeef")).toMatchObject({ ok: false, status: 404 });
    expect(await readVersion(deps, WRITER, id, "../../etc")).toMatchObject({ ok: false, status: 400 });
  });

  it("restores yesterday's version as a new commit: the file equals it and history shows the restore", async () => {
    const id = await threeVersions();
    const h = await loadHistory(deps, WRITER, id);
    if (!h.ok) throw new Error("no history");
    const second = h.revisions[1]!;
    const before = h.revisions.length;
    const res = await restoreVersion(deps, WRITER, actorOf(WRITER), id, second.sha);
    expect(res).toMatchObject({ ok: true, unchanged: false });
    expect(listFiles()[PATH]).toContain("two");
    expect(listFiles()[PATH]).not.toContain("three");
    const after = await loadHistory(deps, WRITER, id);
    if (!after.ok) throw new Error("no history");
    expect(after.revisions).toHaveLength(before + 1);
    expect(after.revisions[0]!.message).toContain("Restore the version of");
    expect(await get(id)).toMatchObject({ body: "two\n", draftBody: null });
  });

  it("restoring the version that is already current commits nothing", async () => {
    const id = await threeVersions();
    const h = await loadHistory(deps, WRITER, id);
    if (!h.ok) throw new Error("no history");
    expect(await restoreVersion(deps, WRITER, actorOf(WRITER), id, h.revisions[0]!.sha)).toMatchObject({
      ok: true,
      unchanged: true,
    });
  });

  it("gives a published post an updated date when the older version says something else", async () => {
    const id = await threeVersions();
    const h = await loadHistory(deps, WRITER, id);
    if (!h.ok) throw new Error("no history");
    const made = await savePost(deps, EDITOR, actorOf(EDITOR), id, {
      statusForFile: "visible",
      also: { status: "visible" },
    });
    expect(made.ok).toBe(true);
    const published = await loadHistory(deps, EDITOR, id);
    if (!published.ok) throw new Error("no history");
    await saveDraft(fx.deps.db, EDITOR, id, { body: "four\n", fields: {} });
    await savePost(deps, EDITOR, actorOf(EDITOR), id, { minorEdit: true });
    expect((await get(id)).contentUpdatedAt).toBeNull();
    await restoreVersion(deps, EDITOR, actorOf(EDITOR), id, published.revisions[0]!.sha);
    expect(await get(id)).toMatchObject({ body: "three\n", contentUpdatedAt: expect.any(Date) });
  });

  it("a Writer cannot restore a version that changes what the site shows; an Editor can", async () => {
    const id = await threeVersions();
    const h = await loadHistory(deps, WRITER, id);
    if (!h.ok) throw new Error("no history");
    const oldest = h.revisions.at(-1)!;
    await fx.deps.db.update(posts).set({ status: "visible" }).where(eq(posts.id, id));
    expect(await restoreVersion(deps, WRITER, actorOf(WRITER), id, oldest.sha)).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(await restoreVersion(deps, EDITOR, actorOf(EDITOR), id, oldest.sha)).toMatchObject({ ok: true });
  });

  it("answers a conflict when GitHub changed the file after the page was opened", async () => {
    const id = await threeVersions();
    const h = await loadHistory(deps, WRITER, id);
    if (!h.ok) throw new Error("no history");
    await externalCommit({
      files: { [PATH]: "---\ntitle: x\n---\nother\n" },
      message: "elsewhere",
      author: { name: "Other", email: "other@example.com" },
    });
    expect(await restoreVersion(deps, WRITER, actorOf(WRITER), id, h.revisions[1]!.sha)).toMatchObject({
      ok: false,
      status: 409,
      code: "conflict",
    });
  });

  it("shows the subject and the line under it, without the co-author trailer", () => {
    expect(
      messageForPeople(
        'Update post "A" (x)\n\nRestore the version of 1 Jan\n\nCo-authored-by: W <w@example.com>',
      ),
    ).toBe('Update post "A" (x) - Restore the version of 1 Jan');
  });
});

describe("delete", () => {
  it("needs DELETE typed, then removes the file with a commit and keeps it restorable", async () => {
    const id = await threeVersions();
    for (const typed of ["", "delete", "Sync stock"]) {
      expect(await deletePost(deps, EDITOR, actorOf(EDITOR), id, typed), typed).toMatchObject({
        ok: false,
        status: 400,
        code: "not_confirmed",
      });
    }
    expect(listFiles()[PATH]).toBeDefined();
    expect(await deletePost(deps, WRITER, actorOf(WRITER), id, "DELETE")).toMatchObject({
      ok: false,
      status: 403,
    });

    expect(await deletePost(deps, EDITOR, actorOf(EDITOR), id, "  DELETE ")).toMatchObject({ ok: true });
    expect(listFiles()[PATH]).toBeUndefined();
    expect((await get(id)).deletedAt).not.toBeNull();
    expect(await loadHistory(deps, EDITOR, id)).toMatchObject({ ok: false, status: 404 });

    const deleted = await listDeleted(deps, EDITOR);
    expect(deleted).toMatchObject({ total: 1, items: [{ id }] });
    const { title, appSlug } = deleted.items[0]!;
    expect((await listDeleted(deps, EDITOR, { search: title.slice(1, 5), app: appSlug })).total).toBe(1);
    expect(await listDeleted(deps, EDITOR, { search: "no such post" })).toEqual({ items: [], total: 0 });
    expect(await listDeleted(deps, EDITOR, { app: "other" })).toEqual({ items: [], total: 0 });
    expect(await listDeleted(deps, EDITOR, { offset: 1 })).toEqual({ items: [], total: 1 });
    expect(await listDeleted(deps, WRITER)).toEqual({ items: [], total: 0 });

    expect(await restoreDeleted(deps, EDITOR, actorOf(EDITOR), id)).toMatchObject({ ok: true });
    expect(listFiles()[PATH]).toContain("three");
    expect((await get(id)).deletedAt).toBeNull();
    expect((await listDeleted(deps, EDITOR)).total).toBe(0);
  });

  it("a post that was never saved to GitHub is dropped without a commit and can come back", async () => {
    const [p] = await fx.deps.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "draft-only",
        title: "Draft only",
        description: "d",
        date: "2027-01-10",
        authorName: "T",
      })
      .returning();
    expect(await deletePost(deps, EDITOR, actorOf(EDITOR), p!.id, "DELETE")).toMatchObject({ ok: true });
    expect(Object.keys(listFiles()).some((f) => f.includes("draft-only"))).toBe(false);
    expect(await restoreDeleted(deps, EDITOR, actorOf(EDITOR), p!.id)).toMatchObject({ ok: true });
  });

  it("answers 404 outside the member's apps", async () => {
    const id = await threeVersions();
    const scoped = { ...EDITOR, member: { ...EDITOR.member, appScope: ["other"] } };
    expect(await deletePost(deps, scoped, actorOf(scoped), id, "DELETE")).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await listDeleted(deps, scoped)).toEqual({ items: [], total: 0 });
  });

  it("refuses to delete when GitHub changed the file meanwhile", async () => {
    const id = await threeVersions();
    await externalCommit({
      files: { [PATH]: "---\ntitle: x\n---\nother\n" },
      message: "elsewhere",
      author: { name: "Other", email: "other@example.com" },
    });
    expect(await deletePost(deps, EDITOR, actorOf(EDITOR), id, "DELETE")).toMatchObject({
      ok: false,
      status: 409,
      code: "conflict",
    });
    expect((await get(id)).deletedAt).toBeNull();
  });
});
