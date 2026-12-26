import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { repoConnection } from "@studio/core/db/schema";
import { mockControl } from "../../../tools/mock-servers/src/client";
import { externalCommit, listFiles } from "../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../tools/mock-servers/src/state";
import { connectRepository, markConnectionLost } from "./connection";
import { gitBlobSha, saveFiles } from "./commit";
import { serializePost as serialize, type PostFile } from "./frontmatter";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "./testing";
import { REGISTRY_SITE } from "@studio/core/testing/site";
import { githubApi } from "./deps";

const serializePost = (post: PostFile) => serialize(post, REGISTRY_SITE);

let fx: GithubFixture;
beforeAll(async () => {
  fx = await createGithubFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.deps.db.delete(repoConnection);
  await connectRepository(fx.deps, TEST_ACTOR, {
    installationId: "1001",
    repository: MOCK_REPO,
    branch: "main",
  });
});

const writer = { name: "Writer One", email: "writer@example.com" };
const post: PostFile = {
  title: "Sync stock levels",
  description: "How Gridora keeps stock in step.",
  date: "2027-01-10",
  draft: true,
  cover: "/blog/gridora/cover.png",
  coverAlt: "A grid of products",
  body: "Hello.\n",
};
const POST_PATH = "src/content/blog/gridora/sync-stock-levels.md";
const IMAGE_PATH = "public/blog/gridora/cover.png";
const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 255, 254]);

const commitsOnBranch = async () => {
  const api = githubApi(fx.deps, "1001");
  return api.history("example-org", "example-store", "", "main", 50);
};

describe("one commit for a post and its images", () => {
  it("adds the post and the cover in a single commit with the co-author line", async () => {
    const before = (await commitsOnBranch()).length;
    const text = serializePost(post);
    const result = await saveFiles(fx.deps, {
      action: "Add",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [
        { path: POST_PATH, text, expectedSha: null },
        { path: IMAGE_PATH, bytes: image },
      ],
    });
    expect(result).toMatchObject({ ok: true, unchanged: false });
    const commits = await commitsOnBranch();
    expect(commits).toHaveLength(before + 1);
    expect(commits[0]!.message).toBe(
      'Add post "Sync stock levels" (gridora)\n\nCo-authored-by: Writer One <writer@example.com>',
    );
    const files = listFiles("main");
    expect(files[POST_PATH]).toBe(text);
    expect(Buffer.from(files[IMAGE_PATH]!, "utf8").length).toBeGreaterThan(0);
    expect(result.ok && result.files.find((f) => f.path === POST_PATH)!.sha).toBe(gitBlobSha(text));
    expect(result.ok && result.commitSha).toBe(commits[0]!.sha);
  });

  it("an update needs the version the editor read, and moves on from it", async () => {
    const first = serializePost(post);
    const added = await saveFiles(fx.deps, {
      action: "Add",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: first, expectedSha: null }],
    });
    const sha = added.ok ? added.files[0]!.sha : "";
    const second = serializePost({ ...post, draft: false });
    const updated = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: second, expectedSha: sha }],
    });
    expect(updated).toMatchObject({ ok: true });
    expect(listFiles("main")[POST_PATH]).toBe(second);
  });

  it("makes no commit when nothing changed", async () => {
    const text = serializePost(post);
    const add = await saveFiles(fx.deps, {
      action: "Add",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text, expectedSha: null }],
    });
    const count = (await commitsOnBranch()).length;
    const again = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text, expectedSha: add.ok ? add.files[0]!.sha : "" }],
    });
    expect(again).toMatchObject({ ok: true, unchanged: true, commitSha: null });
    expect(await commitsOnBranch()).toHaveLength(count);
  });
});

describe("someone edited on GitHub", () => {
  async function start() {
    const text = serializePost(post);
    const added = await saveFiles(fx.deps, {
      action: "Add",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text, expectedSha: null }],
    });
    return added.ok ? added.files[0]!.sha : "";
  }

  it("stops, writes nothing and hands back their version so the member's text is kept", async () => {
    const readSha = await start();
    const theirs = serializePost({ ...post, title: "Edited on GitHub" });
    await externalCommit({ files: { [POST_PATH]: theirs }, message: "Edit on GitHub" });
    const headBefore = (await commitsOnBranch())[0]!.sha;
    const mine = serializePost({ ...post, body: "My unsaved words.\n" });
    const result = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: mine, expectedSha: readSha }],
    });
    expect(result).toMatchObject({ ok: false, code: "conflict", conflict: { path: POST_PATH } });
    expect(!result.ok && "conflict" in result && result.conflict.theirs).toEqual({
      text: theirs,
      sha: gitBlobSha(theirs),
    });
    expect((await commitsOnBranch())[0]!.sha).toBe(headBefore);
    expect(listFiles("main")[POST_PATH]).toBe(theirs);
  });

  it("the member can choose to keep their text by saving again against the new version", async () => {
    const readSha = await start();
    const theirs = serializePost({ ...post, title: "Edited on GitHub" });
    await externalCommit({ files: { [POST_PATH]: theirs } });
    const mine = serializePost({ ...post, body: "Mine wins.\n" });
    const first = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: mine, expectedSha: readSha }],
    });
    expect(first.ok).toBe(false);
    const again = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: mine, expectedSha: gitBlobSha(theirs) }],
    });
    expect(again).toMatchObject({ ok: true });
    expect(listFiles("main")[POST_PATH]).toBe(mine);
  });

  it("a change to some other file does not block the save", async () => {
    const readSha = await start();
    await externalCommit({ files: { "README.md": "someone changed the readme" } });
    const mine = serializePost({ ...post, draft: false });
    const result = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: mine, expectedSha: readSha }],
    });
    expect(result).toMatchObject({ ok: true });
    const files = listFiles("main");
    expect(files[POST_PATH]).toBe(mine);
    expect(files["README.md"]).toBe("someone changed the readme");
  });

  it("treats a moved ref during the save as a conflict only if the file itself changed", async () => {
    const readSha = await start();
    const control = mockControl(fx.mockUrl);
    await control.fail({
      service: "github",
      status: 422,
      times: 1,
      method: "PATCH",
      pathIncludes: "/git/refs/",
    });
    const mine = serializePost({ ...post, draft: false });
    const result = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: mine, expectedSha: readSha }],
    });
    expect(result).toMatchObject({ ok: true });
    expect(listFiles("main")[POST_PATH]).toBe(mine);
  });

  it("reports a post that was deleted on GitHub as a conflict with nothing on their side", async () => {
    const readSha = await start();
    await externalCommit({ files: { [POST_PATH]: null } });
    const result = await saveFiles(fx.deps, {
      action: "Update",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: serializePost(post), expectedSha: readSha }],
    });
    expect(result).toMatchObject({ ok: false, code: "conflict", conflict: { theirs: null } });
  });
});

describe("guards", () => {
  it("refuses to write outside the blog folders", async () => {
    const result = await saveFiles(fx.deps, {
      action: "Add",
      title: "x",
      app: "gridora",
      coAuthor: writer,
      files: [{ path: "src/apps/registry.ts", text: "boom", expectedSha: undefined }],
    });
    expect(result).toMatchObject({ ok: false, code: "path_not_allowed" });
    expect(listFiles("main")["src/apps/registry.ts"]).not.toBe("boom");
  });

  it("refuses to save while GitHub is disconnected and says why", async () => {
    await markConnectionLost(fx.deps);
    const result = await saveFiles(fx.deps, {
      action: "Add",
      title: post.title,
      app: "gridora",
      coAuthor: writer,
      files: [{ path: POST_PATH, text: serializePost(post), expectedSha: null }],
    });
    expect(result).toMatchObject({ ok: false, code: "saving_blocked" });
    expect(!result.ok && result.message).toMatch(/disconnected/i);
  });
});
