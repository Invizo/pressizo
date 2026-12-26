import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addApp } from "@studio/core/apps/add";
import { DELETE_WORD } from "@studio/core/blog/delete-word";
import { saveDraft } from "@studio/core/blog/draft";
import {
  activityLog,
  apps,
  media,
  postRevisions,
  posts,
  postVersions,
  repoConnection,
  settings,
} from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { chosenStorage, POST_STORAGE_KEY } from "@studio/core/site/storage";
import { listFiles } from "../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { actorOf } from "./blog/create";
import { deletePost, loadHistory, readVersion, restoreDeleted, restoreVersion } from "./blog/history";
import { movePost } from "./blog/move";
import { savePost, takeGithubVersion, type PostDeps } from "./blog/save";
import { makeHidden, makeVisible, publishDuePost, schedulePost } from "./blog/visibility";
import { connectRepository } from "./connection";
import { syncRepository } from "./import";
import { changePostStorage } from "./post-storage";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "./testing";

let fx: GithubFixture;
/** As in a Studio without a GitHub App. */
let deps: PostDeps;
let withGithub: PostDeps;
let EDITOR: GuardSession;
const actor = () => actorOf(EDITOR);
const db = () => fx.deps.db;

beforeAll(async () => {
  fx = await createGithubFixture();
  EDITOR = {
    member: { id: fx.auth.ownerId, email: "owner@example.com", name: "Olive Owner", appScope: null },
    role: {
      id: "r",
      key: null,
      name: "R",
      permissions: ["blog.view", "blog.write", "blog.publish", "blog.delete"],
    },
  };
  const rest = {
    db: fx.deps.db,
    timeZone: "Europe/Berlin",
    now: () => fx.auth.clock.now,
    store: {
      get: async (): Promise<Buffer> => {
        throw new Error("no picture is read");
      },
    },
  };
  withGithub = { ...rest, github: fx.deps };
  deps = {
    ...rest,
    github: {
      ...fx.deps,
      config: null,
      api: () => {
        throw new Error("GitHub was asked");
      },
    },
  };
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  fx.auth.clock.now = new Date("2027-12-20T10:00:00.000Z");
  await db().delete(postVersions);
  await db().delete(postRevisions);
  await db().delete(posts);
  await db().delete(media);
  await db().delete(repoConnection);
  await db().delete(apps);
  await db().delete(settings).where(eq(settings.key, POST_STORAGE_KEY));
  await db()
    .insert(apps)
    .values([
      { slug: "gridora", name: "Gridora", blogEnabled: true },
      { slug: "odoosync", name: "OdooSync", blogEnabled: true },
    ]);
});

const toStudio = () => changePostStorage(db(), TEST_ACTOR, "studio", fx.auth.clock.now);
const toGithub = () => changePostStorage(db(), TEST_ACTOR, "github", fx.auth.clock.now);
const connect = () =>
  connectRepository(fx.deps, TEST_ACTOR, { installationId: "1001", repository: MOCK_REPO, branch: "main" });

async function newPost(over: Partial<typeof posts.$inferInsert> = {}) {
  const [row] = await db()
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "sync-stock",
      title: "Sync stock",
      description: "How stock stays in step.",
      date: "2027-01-10",
      body: "First.\n",
      authorId: fx.auth.ownerId,
      authorName: "Olive Owner",
      ...over,
    })
    .returning();
  return row!;
}
const read = async (id: string) => (await db().select().from(posts).where(eq(posts.id, id)))[0]!;
const versions = () => db().select().from(postVersions).orderBy(asc(postVersions.id));
async function write(id: string, body: string) {
  await saveDraft(db(), EDITOR, id, { body, fields: {} });
  const saved = await savePost(deps, EDITOR, actor(), id);
  expect(saved).toMatchObject({ ok: true });
  return saved as Extract<typeof saved, { ok: true }>;
}

describe("posts kept in the Studio, without a GitHub App", () => {
  beforeEach(async () => {
    expect(await toStudio()).toMatchObject({ ok: true, storage: "studio" });
  });

  it("saves, says so when nothing changed, and lists every version with its author", async () => {
    const p = await newPost();
    const first = await savePost(deps, EDITOR, actor(), p.id);
    expect(first).toMatchObject({ ok: true, unchanged: false });
    expect(await savePost(deps, EDITOR, actor(), p.id)).toMatchObject({
      ok: true,
      unchanged: true,
      commitSha: null,
    });
    await write(p.id, "Second.\n");
    expect((await read(p.id)).body).toBe("Second.\n");
    const history = await loadHistory(deps, EDITOR, p.id);
    expect(history).toMatchObject({ ok: true, stale: false });
    if (!history.ok) return;
    expect(history.revisions).toHaveLength(2);
    expect(history.revisions[0]).toMatchObject({ authorName: "Olive Owner" });
    expect(listFiles()["src/content/blog/gridora/sync-stock.md"]).toBeUndefined();
  });

  it("restores an older version as a new one", async () => {
    const p = await newPost();
    const first = await write(p.id, "First.\n");
    await write(p.id, "Second.\n");
    const old = await readVersion(deps, EDITOR, p.id, first.commitSha!);
    expect(JSON.stringify(old)).toContain("First.");
    expect(await restoreVersion(deps, EDITOR, actor(), p.id, first.commitSha!)).toMatchObject({
      ok: true,
      message: expect.stringContaining("as a new version"),
    });
    expect((await read(p.id)).body).toBe("First.\n");
    expect(await versions()).toHaveLength(3);
  });

  it("makes a post visible, hides it, and never speaks of a commit or a deploy", async () => {
    const p = await newPost();
    const shown = await makeVisible(deps, EDITOR, actor(), p.id);
    expect(shown).toMatchObject({ ok: true });
    expect((await read(p.id)).status).toBe("visible");
    const hidden = await makeHidden(deps, EDITOR, actor(), p.id);
    expect((await read(p.id)).status).toBe("hidden");
    for (const r of [shown, hidden]) expect("message" in r && r.message).not.toMatch(/commit|deploy|GitHub/i);
  });

  it("publishes a scheduled post at its time", async () => {
    const p = await newPost();
    expect(await schedulePost(deps, EDITOR, actor(), p.id, "2027-12-20T12:00")).toMatchObject({ ok: true });
    expect(await publishDuePost(deps, p.id, { finalAttempt: true })).toEqual({ done: "skipped" });
    fx.auth.clock.now = new Date("2027-12-20T11:00:30.000Z");
    expect(await publishDuePost(deps, p.id, { finalAttempt: true })).toEqual({ done: "published" });
    expect((await read(p.id)).status).toBe("visible");
    expect((await versions()).at(-1)!.text).toContain("draft: false");
  });

  it("deletes a post and brings it back", async () => {
    const p = await newPost();
    await write(p.id, "Keep me.\n");
    expect(await deletePost(deps, EDITOR, actor(), p.id, DELETE_WORD)).toMatchObject({
      ok: true,
    });
    expect((await versions()).at(-1)).toMatchObject({ sha: null, text: null });
    expect(await restoreDeleted(deps, EDITOR, actor(), p.id)).toMatchObject({ ok: true });
    expect(await read(p.id)).toMatchObject({ deletedAt: null, body: "Keep me.\n" });
    await write(p.id, "Goes on.\n");
  });

  it("moves a post to another app and to another address", async () => {
    const p = await newPost();
    await write(p.id, "Text.\n");
    expect(await movePost(deps, EDITOR, actor(), p.id, "odoosync")).toMatchObject({ ok: true });
    await saveDraft(db(), EDITOR, p.id, { body: "Text.\n", fields: { slug: "new-address" } });
    expect(await savePost(deps, EDITOR, actor(), p.id)).toMatchObject({ ok: true });
    expect(await read(p.id)).toMatchObject({ appSlug: "odoosync", slug: "new-address" });
    const last = new Map((await versions()).map((v) => [v.path, v.sha]));
    expect([...last.values()].filter(Boolean)).toHaveLength(1);
  });

  it("does not overwrite a newer save, and lets the person choose", async () => {
    const p = await newPost();
    await write(p.id, "Base.\n");
    const before = (await read(p.id)).fileSha;
    await write(p.id, "Newer, by someone else.\n");
    await db().update(posts).set({ fileSha: before }).where(eq(posts.id, p.id));
    await saveDraft(db(), EDITOR, p.id, { body: "Mine.\n", fields: {} });
    const refused = await savePost(deps, EDITOR, actor(), p.id);
    expect(refused).toMatchObject({ ok: false, status: 409, code: "conflict" });
    expect("conflict" in refused && refused.conflict?.theirs?.text).toContain("Newer, by someone else.");
    expect(await takeGithubVersion(deps, EDITOR, actor(), p.id)).toEqual({ ok: true });
    expect((await read(p.id)).body).toBe("Newer, by someone else.\n");
  });

  it("two saves at once: one version each or a conflict, never a lost text", async () => {
    const p = await newPost();
    await write(p.id, "Base.\n");
    const text = (word: string) => ({
      action: "Update" as const,
      title: "T",
      app: "gridora",
      coAuthor: { name: "O", email: "owner@example.com" },
      word,
    });
    const { saveFiles } = await import("./commit");
    const { fileSha } = await read(p.id);
    const path = (await versions())[0]!.path;
    const results = await Promise.all(
      ["one", "two"].map((word) => {
        const { word: body, ...input } = text(word);
        return saveFiles(deps.github, { ...input, files: [{ path, text: body, expectedSha: fileSha }] });
      }),
    );
    expect(results.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(await versions()).toHaveLength(2);
  });

  it("refuses to connect a repository", async () => {
    expect(await connect()).toMatchObject({ ok: false, code: "kept_in_studio" });
  });

  it("adds an app by its name, once", async () => {
    expect(await addApp(db(), TEST_ACTOR, "  Fraud   Guard ")).toEqual({
      ok: true,
      slug: "fraud-guard",
      name: "Fraud Guard",
    });
    expect(await addApp(db(), TEST_ACTOR, "Fraud Guard")).toMatchObject({ ok: false, status: 409 });
    expect(await addApp(db(), TEST_ACTOR, "???")).toMatchObject({ ok: false, status: 422 });
    expect(await addApp(db(), TEST_ACTOR, 7)).toMatchObject({ ok: false, status: 422 });
  });
});

describe("changing where posts are kept", () => {
  it("starts without a choice, and apps then come from the repository only", async () => {
    expect(await chosenStorage(db())).toBeNull();
    expect(await addApp(db(), TEST_ACTOR, "Another")).toMatchObject({ ok: false, code: "apps_from_site" });
  });

  it("copies the posts from GitHub, disconnects it, and they can be saved at once", async () => {
    await connect();
    const p = await newPost();
    expect(await savePost(withGithub, EDITOR, actor(), p.id)).toMatchObject({ ok: true });
    const onGithub = listFiles()["src/content/blog/gridora/sync-stock.md"];
    await saveDraft(db(), EDITOR, p.id, { body: "Not saved yet.\n", fields: {} });

    const moved = await toStudio();
    expect(moved).toMatchObject({ ok: true });
    expect("posts" in moved && moved.posts).toBeGreaterThanOrEqual(1);
    expect(await db().select().from(repoConnection)).toHaveLength(0);
    expect((await read(p.id)).draftBody).toBe("Not saved yet.\n");
    expect(await savePost(deps, EDITOR, actor(), p.id)).toMatchObject({ ok: true, unchanged: false });
    expect(listFiles()["src/content/blog/gridora/sync-stock.md"]).toBe(onGithub);
    const actions = (await db().select().from(activityLog)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["github.disconnected", "posts.storage_changed"]));
  });

  it("brings back a post that was deleted while it was on GitHub", async () => {
    await connect();
    const p = await newPost({ body: "Was deleted.\n" });
    await savePost(withGithub, EDITOR, actor(), p.id);
    expect(await deletePost(withGithub, EDITOR, actor(), p.id, DELETE_WORD)).toMatchObject({
      ok: true,
    });
    await toStudio();
    expect(await restoreDeleted(deps, EDITOR, actor(), p.id)).toMatchObject({ ok: true });
    expect((await read(p.id)).body).toBe("Was deleted.\n");
  });

  it("back to GitHub: reading the repository neither deletes nor overwrites what was written here", async () => {
    await connect();
    const p = await newPost();
    await savePost(withGithub, EDITOR, actor(), p.id);
    await toStudio();
    await write(p.id, "Written here.\n");
    const only = await newPost({ slug: "only-here", title: "Only here", body: "Never on GitHub.\n" });
    expect(await makeVisible(deps, EDITOR, actor(), only.id)).toMatchObject({ ok: true });

    expect(await toGithub()).toMatchObject({ ok: true, posts: 2 });
    expect(await read(only.id)).toMatchObject({ status: "hidden", fileSha: null });
    expect(await connect()).toMatchObject({ ok: true });
    await syncRepository(fx.deps, TEST_ACTOR);
    expect(await read(only.id)).toMatchObject({ deletedAt: null, draftBody: "Never on GitHub.\n" });
    expect(await read(p.id)).toMatchObject({ deletedAt: null, draftBody: "Written here.\n" });
    expect(await savePost(withGithub, EDITOR, actor(), only.id)).toMatchObject({ ok: true });
    expect(await savePost(withGithub, EDITOR, actor(), p.id)).toMatchObject({ ok: true });
    expect(listFiles()["src/content/blog/gridora/sync-stock.md"]).toContain("Written here.");
  });

  it("there and back without GitHub: every post goes on from its last version, and a deleted address is free", async () => {
    await toStudio();
    const p = await newPost();
    await write(p.id, "One.\n");
    const gone = await newPost({ slug: "gone", title: "Gone" });
    await write(gone.id, "Gone.\n");
    await toGithub();
    expect(await deletePost(withGithub, EDITOR, actor(), gone.id, DELETE_WORD)).toMatchObject({ ok: true });
    await toStudio();
    await write(p.id, "Two.\n");
    const again = await newPost({ slug: "gone", title: "Gone" });
    await write(again.id, "A new post at the same address.\n");
    const history = await loadHistory(deps, EDITOR, p.id);
    expect(history.ok && history.revisions).toHaveLength(2);
  });

  it("choosing the same place again changes nothing", async () => {
    await toStudio();
    const count = (await db().select().from(activityLog)).length;
    expect(await toStudio()).toEqual({ ok: true, storage: "studio", posts: 0 });
    expect(await db().select().from(activityLog)).toHaveLength(count);
  });
});
