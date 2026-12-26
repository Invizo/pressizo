import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, ideas, media, posts, repoConnection } from "@studio/core/db/schema";
import { blogFileName } from "@studio/core/media/names";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { connectRepository } from "../connection";
import { createGithubFixture, MOCK_REPO, type GithubFixture } from "../testing";
import { actorOf } from "./create";
import { movePost } from "./move";
import { savePost, type PostDeps } from "./save";

let fx: GithubFixture;
let deps: PostDeps;
const session = (perms: string[]): GuardSession => ({
  member: { id: "", email: "writer@example.com", name: "Wren Writer", appScope: null },
  role: { id: "r", key: null, name: "R", permissions: perms },
});
const WRITER = session(["blog.view", "blog.write"]);
const EDITOR = session(["blog.view", "blog.write", "blog.publish"]);

beforeAll(async () => {
  fx = await createGithubFixture();
  const id = await fx.auth.addMember("writer@example.com");
  WRITER.member.id = id;
  EDITOR.member.id = id;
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
  await deps.db.delete(ideas);
  await deps.db.delete(posts);
  await deps.db.delete(media);
  await deps.db.delete(repoConnection);
  await deps.db.delete(apps);
  await connectRepository(fx.deps, actorOf(EDITOR), {
    installationId: "1001",
    repository: MOCK_REPO,
    branch: "main",
  });
  await deps.db
    .insert(apps)
    .values([
      { slug: "gridora", name: "Gridora", inSite: true, blogEnabled: true },
      { slug: "syncflow", name: "Syncflow", inSite: true, blogEnabled: true },
    ])
    .onConflictDoNothing();
});

async function saved(status: "hidden" | "scheduled" = "hidden", body = "Some text about stock.") {
  const [row] = await deps.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "stock-guide",
      title: "Stock guide",
      description: "How stock stays in step.",
      date: "2027-03-16",
      body,
      status,
    })
    .returning();
  const out = await savePost(deps, EDITOR, actorOf(EDITOR), row!.id);
  expect(out.ok).toBe(true);
  return row!.id;
}

describe("moving a post that is on GitHub", () => {
  it("moves the file and the post in one go", async () => {
    const id = await saved();
    expect(await movePost(deps, WRITER, actorOf(WRITER), id, "syncflow")).toMatchObject({ ok: true });
    const files = Object.keys(listFiles("main"));
    expect(files).toContain("src/content/blog/syncflow/stock-guide.md");
    expect(files).not.toContain("src/content/blog/gridora/stock-guide.md");
    const [post] = await deps.db.select().from(posts).where(eq(posts.id, id));
    expect(post).toMatchObject({ appSlug: "syncflow", slug: "stock-guide" });
  });

  it("takes its picture and its idea along, and leaves links to other posts alone", async () => {
    const [m] = await deps.db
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
    const file = blogFileName(m!);
    const link = "[Sync guide](/blog/gridora/sync-guide)";
    const id = await saved("hidden", `See ${link}.\n\n![A chart](/blog/gridora/${file})\n`);
    await deps.db.insert(ideas).values({ text: "Idea", appSlug: "gridora", postId: id });
    expect(await movePost(deps, WRITER, actorOf(WRITER), id, "syncflow")).toMatchObject({ ok: true });
    const files = listFiles("main");
    const text = files["src/content/blog/syncflow/stock-guide.md"];
    expect(text).toContain(`![A chart](/blog/syncflow/${file})`);
    expect(text).toContain(link);
    expect(Object.keys(files)).toContain(`public/blog/syncflow/${file}`);
    const [idea] = await deps.db.select().from(ideas).where(eq(ideas.postId, id));
    expect(idea?.appSlug).toBe("syncflow");
    // The post can be saved again from its new app, and the old app keeps the use of the picture.
    expect(await savePost(deps, WRITER, actorOf(WRITER), id)).toMatchObject({ ok: true, unchanged: true });
    const [kept] = await deps.db.select().from(media).where(eq(media.id, m!.id));
    expect(kept?.appSlug).toBeNull();
  });

  it("refuses a writer for a scheduled post, and an unknown app", async () => {
    const id = await saved("scheduled");
    expect(await movePost(deps, WRITER, actorOf(WRITER), id, "syncflow")).toMatchObject({ status: 403 });
    expect(await movePost(deps, EDITOR, actorOf(EDITOR), id, "nope")).toMatchObject({ status: 404 });
  });
});
