import { randomUUID } from "node:crypto";
import { editorState, saveDraft } from "@studio/core/blog/draft";
import { getPost, listPosts, postById } from "@studio/core/blog/list";
import {
  apps,
  media,
  members,
  notifications,
  postRevisions,
  posts,
  postSites,
  repoConnection,
  settings,
} from "@studio/core/db/schema";
import { blogFileName } from "@studio/core/media/names";
import { POST_STORAGE_KEY, storeStorage } from "@studio/core/site/storage";
import { connectRepository } from "@studio/github/connection";
import { loadHistory } from "@studio/github/blog/history";
import { MOCK_REPO, TEST_ACTOR } from "@studio/github/testing";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { currentHead, externalCommit, listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import type { CallResult } from "../run";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let owner = "";
let writeOnly = "";
let writer = "";
let writerId = "";
let viewer = "";
let onlyStackly = "";

beforeAll(async () => {
  fx = await createStudioFixture();
  owner = (await fx.token()).token;
  writeOnly = (await fx.token({ scopes: ["read", "write"] })).token;
  ({ token: writer, memberId: writerId } = await fx.token({ role: "writer" }));
  viewer = (await fx.token({ role: "viewer" })).token;
  onlyStackly = (await fx.token({ role: "editor", memberApps: ["stackly"] })).token;
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  // The limit on calls counts per minute.
  later(120);
  const { db } = fx.auth;
  await db.delete(postRevisions);
  await db.delete(posts);
  await db.delete(notifications);
  await db.delete(repoConnection);
  await fx.settings({ publishing: true, readOnly: false });
  await connectRepository(fx.github, TEST_ACTOR, {
    installationId: "1001",
    repository: MOCK_REPO,
    branch: "main",
  });
  await db.update(apps).set({ blogEnabled: true, inSite: true });
});

const path = (slug: string, app = "gridora") => `src/content/blog/${app}/${slug}.md`;
/** Time passes between two steps, as it does for people. */
const later = (seconds = 1) => (fx.auth.clock.now = new Date(fx.auth.clock.now.getTime() + seconds * 1000));

async function row(over: Partial<typeof posts.$inferInsert> = {}) {
  const [post] = await fx.auth.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "sync-stock",
      title: "Sync stock",
      description: "How stock stays in step.",
      date: "2027-01-10",
      body: "Hello.\n",
      authorId: fx.auth.ownerId,
      authorName: "Owner",
      ...over,
    })
    .returning();
  return post!;
}
const revision = async (id: string, token = owner) => (await fx.ok(token, "get_post", { id })).revision;
/** A post that is on the site, made the way a member makes it. */
async function visible() {
  const { id } = await row();
  await fx.ok(owner, "show_post", { id, revision: await revision(id) });
  later();
  return { id, revision: await revision(id) };
}
const errorOf = (result: CallResult) => {
  if (result.ok) throw new Error("the call was not refused");
  return result.error;
};
const refused = (status: number, code: string) => ({ ok: false, status, error: { code } });
const stored = async (id: string) => (await postById(fx.auth.db, id))!;

describe("reading posts", () => {
  it("lists what the service lists, with a cursor that is not moved by a new post", async () => {
    for (let i = 0; i < 5; i++)
      await row({
        slug: `post-${i}`,
        title: `Post ${i}`,
        createdAt: new Date(Date.UTC(2027, 0, 1, 0, 0, i)),
      });
    const first = await fx.ok(owner, "list_posts", { limit: 2 });
    expect(first.posts.map((p: { slug: string }) => p.slug)).toEqual(["post-4", "post-3"]);
    await row({ slug: "newest", createdAt: new Date(Date.UTC(2027, 0, 2)) });
    const seen = [...first.posts];
    for (let cursor = first.nextCursor; cursor;) {
      const next = await fx.ok(owner, "list_posts", { limit: 2, cursor });
      seen.push(...next.posts);
      cursor = next.nextCursor;
    }
    expect(seen.map((p) => p.slug)).toEqual(["post-4", "post-3", "post-2", "post-1", "post-0"]);
    const { session } = await fx.callerOf(owner);
    const service = await listPosts(fx.auth.db, session, {});
    const all = await fx.ok(owner, "list_posts", {});
    expect(all.posts.map((p: { id: string }) => p.id).sort()).toEqual(service.items.map((p) => p.id).sort());
    expect(JSON.stringify(all)).not.toContain("Hello.");
    expect(await fx.call(owner, "list_posts", { cursor: "bm9wZQ" })).toMatchObject(
      refused(400, "invalid_input"),
    );
  });

  it("filters by app, status and words, and hides posts of apps whose blog is off", async () => {
    await row({ slug: "a", title: "Alpha", status: "in_review" });
    await row({ slug: "b", title: "Beta", appSlug: "stackly" });
    const slugs = async (input: object) =>
      (await fx.ok(owner, "list_posts", input)).posts.map((p: { slug: string }) => p.slug);
    expect(await slugs({ app: "stackly" })).toEqual(["b"]);
    expect(await slugs({ status: "in_review" })).toEqual(["a"]);
    expect(await slugs({ search: "alph" })).toEqual(["a"]);
    await fx.auth.db.update(apps).set({ blogEnabled: false }).where(eq(apps.slug, "stackly"));
    expect(await slugs({})).toEqual(["a"]);
  });

  it("shows the draft with its problems, and changes the revision with every autosave", async () => {
    const { id } = await row({ description: "" });
    const before = await fx.ok(owner, "get_post", { id });
    expect(before).toMatchObject({
      app: "gridora",
      status: "hidden",
      body: "Hello.\n",
      unsavedChanges: true,
      link: `${fx.studio.appUrl}/posts/${id}`,
    });
    expect(before.problems).toEqual([{ field: "description", message: expect.any(String) }]);
    const { session } = await fx.callerOf(owner);
    const { fields } = editorState((await getPost(fx.auth.db, session, id))!);
    await saveDraft(fx.auth.db, session, id, { body: "Edited in the browser.", fields }, later());
    const after = await fx.ok(owner, "get_post", { id });
    expect(after.body).toBe("Edited in the browser.");
    expect(after.revision).not.toBe(before.revision);
  });

  it("gives a member of one app the same 404 for another app's post as for none, without a name", async () => {
    const { id } = await row();
    await row({ appSlug: "stackly", slug: "mine" });
    const missing = randomUUID();
    for (const [name, more] of [
      ["get_post", {}],
      ["get_post_history", {}],
      ["update_post_draft", { revision: "x", title: "Taken" }],
      ["save_post", { revision: "x" }],
      ["delete_post", { revision: "x" }],
      ["show_post", { revision: "x" }],
      ["hide_post", {}],
      ["undelete_post", {}],
    ] as const) {
      const other = await fx.call(onlyStackly, name, { id, ...more });
      const none = await fx.call(onlyStackly, name, { id: missing, ...more });
      expect(other, name).toMatchObject(refused(404, "not_found"));
      expect(other, name).toEqual(none);
      expect(JSON.stringify(other)).not.toMatch(/gridora/i);
    }
    expect((await fx.ok(onlyStackly, "list_posts")).posts.map((p: { slug: string }) => p.slug)).toEqual([
      "mine",
    ]);
    expect(await fx.call(onlyStackly, "list_posts", { app: "gridora" })).toMatchObject(
      refused(404, "not_found"),
    );
    expect(await fx.call(onlyStackly, "create_post", { app: "gridora", title: "No" })).toMatchObject(
      refused(404, "not_found"),
    );
    expect((await stored(id)).title).toBe("Sync stock");
  });

  it("lists the versions the service has, and one version's file", async () => {
    const { id } = await visible();
    const history = await fx.ok(owner, "get_post_history", { id });
    const deps = (await fx.studio.posts())!;
    const service = await loadHistory(deps, (await fx.callerOf(owner)).session, id);
    if (!service.ok) throw new Error(service.message);
    expect(history.versions.map((v: { version: string }) => v.version)).toEqual(
      service.revisions.map((r) => r.sha),
    );
    expect(history).toMatchObject({ stale: false, file: null });
    const version = history.versions[0].version;
    expect((await fx.ok(owner, "get_post_history", { id, version })).file).toBe(
      listFiles()[path("sync-stock")],
    );
    expect(await fx.call(owner, "get_post_history", { id, version: "0123456" })).toMatchObject(
      refused(404, "not_found"),
    );
  });
});

describe("writing", () => {
  it("creates once for one repeat key, writes the draft and sends it for review with the usual notice", async () => {
    const first = await fx.ok(writer, "create_post", { app: "gridora", title: "Move stock" }, "key-create-1");
    const again = await fx.ok(writer, "create_post", { app: "gridora", title: "Move stock" }, "key-create-1");
    expect(again).toEqual(first);
    expect(first).toMatchObject({ slug: "move-stock", status: "hidden" });
    expect(await fx.auth.db.select().from(posts)).toHaveLength(1);
    later();
    const draft = await fx.ok(writer, "update_post_draft", {
      id: first.id,
      revision: first.revision,
      description: "How to move stock.",
      body: "The text Claude sent.\n",
    });
    expect(draft.problems).toEqual([]);
    expect(JSON.stringify(draft)).not.toContain("The text Claude sent.");
    later();
    const sent = await fx.ok(writer, "send_post_for_review", { id: first.id, revision: draft.revision });
    expect(sent.status).toBe("in_review");
    expect(listFiles()[path("move-stock")]).toMatch(/draft: true[\s\S]*The text Claude sent\./);
    const told = await fx.auth.db
      .select()
      .from(notifications)
      .where(eq(notifications.kind, "post.review_requested"));
    expect(told.map((n) => n.memberId)).toContain(fx.auth.ownerId);
    expect((await stored(first.id)).authorId).toBe(writerId);
  });

  it("keeps the fields that were not sent, and names the ones that are wrong", async () => {
    const { id } = await row({ tags: ["stock"], cover: null });
    const change = await fx.ok(owner, "update_post_draft", {
      id,
      revision: await revision(id),
      title: "",
      canonicalUrl: "https://example.com/first",
    });
    expect(change.problems.map((p: { field: string }) => p.field)).toEqual(["title"]);
    expect(await fx.ok(owner, "get_post", { id })).toMatchObject({
      title: "",
      description: "How stock stays in step.",
      canonicalUrl: "https://example.com/first",
      tags: ["stock"],
      body: "Hello.\n",
    });
    const bad = async (input: object) =>
      fx.call(owner, "update_post_draft", { id, revision: change.revision, ...input });
    expect(await bad({ colour: "red" })).toMatchObject({ error: { problems: [{ field: "colour" }] } });
    expect(await bad({ title: "x".repeat(301) })).toMatchObject({
      error: { problems: [{ field: "title" }] },
    });
    expect(await bad({})).toMatchObject(refused(400, "invalid_input"));
  });

  describe("on several websites", () => {
    beforeEach(() => storeStorage(fx.auth.db, "studio", null));
    afterEach(() => fx.auth.db.delete(settings).where(eq(settings.key, POST_STORAGE_KEY)));
    const problem = (message: string) => ({
      ...refused(400, "invalid_input"),
      error: { problems: [{ field: "websites", message: expect.stringContaining(message) }] },
    });

    it("lists the post for each of its websites and names those the tool reaches", async () => {
      const { id } = await row();
      await fx.auth.db
        .insert(postSites)
        .values({ postId: id, appSlug: "stackly", slug: "there", date: "2027-02-01" });
      const { posts: found } = await fx.ok(owner, "list_posts", { app: "stackly" });
      expect(found).toEqual([
        expect.objectContaining({ id, app: "gridora", websites: ["stackly"], otherWebsites: 0 }),
      ]);
    });

    it("changes the category and the websites, and fills in what was left out", async () => {
      const { id } = await row({ category: "News" });
      const change = async (input: object) => {
        later();
        await fx.ok(owner, "update_post_draft", { id, revision: await revision(id), ...input });
        return fx.ok(owner, "get_post", { id });
      };
      expect(await fx.ok(owner, "get_post", { id })).toMatchObject({
        category: "News",
        websites: [],
        otherWebsites: 0,
      });
      const added = await change({
        category: "Guides",
        websites: [{ app: "stackly", category: "Bundles", tags: ["stock"] }],
      });
      const stackly = {
        app: "stackly",
        slug: "sync-stock",
        category: "Bundles",
        tags: ["stock"],
        date: "2027-01-10",
      };
      expect(added).toMatchObject({ category: "Guides", websites: [stackly] });
      expect((await change({ websites: [{ app: "stackly", date: "2027-02-01" }] })).websites).toEqual([
        { ...stackly, date: "2027-02-01" },
      ]);
      expect((await change({ title: "Another title" })).websites).toHaveLength(1);
      expect((await change({ websites: [] })).websites).toEqual([]);
    });

    it("counts a website it cannot reach without naming it, and leaves it on the post", async () => {
      const { id } = await row({ appSlug: "stackly" });
      await fx.ok(owner, "update_post_draft", {
        id,
        revision: await revision(id),
        websites: [{ app: "gridora", slug: "secret-address" }],
      });
      later();
      const read = await fx.ok(onlyStackly, "get_post", { id });
      expect(read).toMatchObject({ websites: [], otherWebsites: 1 });
      expect(JSON.stringify(read)).not.toMatch(/gridora|secret-address/);
      await fx.ok(onlyStackly, "update_post_draft", { id, revision: read.revision, websites: [] });
      expect((await fx.ok(owner, "get_post", { id })).websites).toMatchObject([{ app: "gridora" }]);
    });

    it("says which website it refuses, and changes nothing", async () => {
      const { id } = await row();
      const send = async (websites: object[], token = owner) =>
        fx.call(token, "update_post_draft", { id, revision: await revision(id), title: "New", websites });
      expect(await send([{ app: "nowhere" }])).toMatchObject(problem('no app "nowhere"'));
      expect(await send([{ app: "gridora" }])).toMatchObject(problem("own app"));
      expect(await send([{ app: "stackly" }, { app: "stackly" }])).toMatchObject(problem("twice"));
      expect(await fx.ok(owner, "get_post", { id })).toMatchObject({ title: "Sync stock", websites: [] });
    });

    it("keeps a post on one website while posts live on GitHub", async () => {
      await storeStorage(fx.auth.db, "github", null);
      const { id } = await row();
      expect(
        await fx.call(owner, "update_post_draft", {
          id,
          revision: await revision(id),
          websites: [{ app: "stackly" }],
        }),
      ).toMatchObject(problem("one website only"));
    });
  });

  it("does not overwrite a newer draft", async () => {
    const { id } = await row();
    const read = await revision(id);
    const { session } = await fx.callerOf(owner);
    const { fields } = editorState(await stored(id));
    await saveDraft(fx.auth.db, session, id, { body: "The member's text.", fields }, later());
    const files = listFiles();
    for (const [name, more] of [
      ["update_post_draft", { body: "The tool's text." }],
      ["save_post", {}],
      ["show_post", {}],
      ["schedule_post", { at: "2027-02-01T09:00" }],
      ["send_post_for_review", {}],
      ["delete_post", {}],
    ] as const)
      expect(await fx.call(owner, name, { id, revision: read, ...more }), name).toMatchObject({
        ...refused(409, "conflict"),
        error: { message: expect.stringContaining("Read it again") },
      });
    expect(await stored(id)).toMatchObject({
      draftBody: "The member's text.",
      status: "hidden",
      deletedAt: null,
    });
    expect(listFiles()).toEqual(files);
  });

  it("refuses to save a post that breaks the site's rules, with the problems", async () => {
    const { id } = await row({ description: "", body: "![](/blog/gridora/none.png)" });
    const files = listFiles();
    const result = await fx.call(owner, "save_post", { id, revision: await revision(id) });
    expect(result).toMatchObject(refused(422, "checks_failed"));
    const fields = errorOf(result).problems?.map((p) => p.field);
    expect(fields).toEqual(expect.arrayContaining(["description", "body"]));
    expect(listFiles()).toEqual(files);
  });

  it("saves a hidden post with the image it uses, and says who settles a newer file on GitHub", async () => {
    const image = await fx.addMedia({ name: "warehouse.jpg" });
    await fx.auth.db.update(media).set({ description: "A warehouse" }).where(eq(media.id, image.id));
    const { id } = await row({
      cover: `/blog/gridora/${blogFileName(image)}`,
      coverAlt: "A warehouse",
    });
    const saved = await fx.ok(writeOnly, "save_post", { id, revision: await revision(id) });
    expect(saved).toMatchObject({ status: "hidden", commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(listFiles()[path("sync-stock")]).toContain("draft: true");
    await externalCommit({ files: { [path("sync-stock")]: "changed on GitHub" } });
    later();
    const draft = await fx.ok(owner, "update_post_draft", { id, revision: saved.revision, body: "Mine.\n" });
    expect(await fx.call(owner, "save_post", { id, revision: draft.revision })).toMatchObject({
      ...refused(409, "conflict"),
      error: { message: expect.stringContaining(`${fx.studio.appUrl}/posts/${id}`) },
    });
    expect(listFiles()[path("sync-stock")]).toBe("changed on GitHub");
  });

  it("goes back to an older version as a new commit", async () => {
    const { id } = await row();
    const one = await fx.ok(owner, "save_post", { id, revision: await revision(id) });
    later();
    const draft = await fx.ok(owner, "update_post_draft", { id, revision: one.revision, body: "Second.\n" });
    const two = await fx.ok(owner, "save_post", { id, revision: draft.revision });
    later();
    const back = await fx.ok(writeOnly, "restore_post_version", {
      id,
      revision: two.revision,
      version: one.commit,
    });
    expect(back.status).toBe("hidden");
    expect(listFiles()[path("sync-stock")]).toContain("Hello.");
  });
});

describe("what the site shows", () => {
  it("shows, hides, schedules, cancels, approves and sends back", async () => {
    const { id } = await row({ authorId: writerId });
    const go = async (name: string, more: object = {}) => {
      later();
      return fx.ok(owner, name, { id, ...more });
    };
    const now = async () => ({ revision: await revision(id) });
    expect((await go("show_post", await now())).status).toBe("visible");
    expect(listFiles()[path("sync-stock")]).toContain("draft: false");
    expect((await go("hide_post")).status).toBe("hidden");
    expect(listFiles()[path("sync-stock")]).toContain("draft: true");
    const planned = await go("schedule_post", { ...(await now()), at: "2027-02-01T09:00" });
    expect(planned).toMatchObject({ status: "scheduled", scheduledAt: "2027-02-01T08:00:00.000Z" });
    expect(await go("cancel_post_schedule")).toMatchObject({ status: "hidden", scheduledAt: null });
    await go("send_post_for_review", await now());
    expect((await go("send_post_back", { note: "Add a picture." })).status).toBe("hidden");
    expect((await fx.ok(owner, "get_post", { id })).reviewNote).toBe("Add a picture.");
    await go("send_post_for_review", await now());
    expect((await go("approve_post", await now())).status).toBe("hidden");
    expect(await fx.call(owner, "hide_post", { id })).toMatchObject(refused(409, "wrong_status"));
    const past = { id, ...(await now()), at: "2020-01-01T09:00" };
    expect(await fx.call(owner, "schedule_post", past)).toMatchObject(refused(400, "in_the_past"));
  });

  it("takes a post back from review", async () => {
    const { id } = await row({ authorId: writerId });
    await fx.ok(writer, "send_post_for_review", { id, revision: await revision(id, writer) });
    later();
    const post = await stored(id);
    expect(post.status).toBe("in_review");
    expect((await fx.ok(writer, "take_post_back", { id })).status).toBe("hidden");
    expect(await fx.call(writer, "take_post_back", { id })).toMatchObject(refused(409, "wrong_status"));
    expect(await fx.call(viewer, "take_post_back", { id })).toMatchObject(refused(403, "forbidden"));
  });

  it("moves a saved post to another app, and a visible one only with publish", async () => {
    const { id } = await visible();
    expect(await fx.call(writeOnly, "move_post_to_app", { id, app: "stackly" })).toMatchObject(
      refused(403, "insufficient_scope"),
    );
    expect(await fx.call(owner, "move_post_to_app", { id, app: "nowhere" })).toMatchObject(
      refused(404, "not_found"),
    );
    const mine = await fx.assistant("owner");
    expect(await mine.card("move_post_to_app", { id, app: "stackly" })).toMatchObject({
      item: "Sync stock",
      public: true,
      fields: [{ label: "App", before: "Gridora", after: "Stackly" }],
    });
    await fx.ok(owner, "move_post_to_app", { id, app: "stackly" });
    expect((await stored(id)).appSlug).toBe("stackly");
    expect(listFiles()[path("sync-stock", "stackly")]).toContain("Hello.");
    expect(listFiles()[path("sync-stock")]).toBeUndefined();
  });

  it("gives a post another author, from the members who may write for its website", async () => {
    const { id } = await row();
    const { items } = await fx.ok(owner, "list_post_authors", { id });
    const wanted = items.find((a: { id: string }) => a.id === writerId);
    const mine = await fx.assistant("owner");
    expect((await mine.card("set_post_author", { id, authorId: writerId })).fields).toEqual([
      { label: "Author", before: null, after: wanted.name },
    ]);
    await fx.ok(owner, "set_post_author", { id, authorId: writerId });
    expect((await stored(id)).authorId).toBe(writerId);
    const nobody = { id, authorId: randomUUID() };
    expect((await fx.call(owner, "set_post_author", nobody)).ok).toBe(false);
    expect(await fx.call(writeOnly, "set_post_author", { id, authorId: writerId })).toMatchObject(
      refused(403, "insufficient_scope"),
    );
    expect(await fx.call(writer, "list_post_authors", { id })).toMatchObject(refused(403, "forbidden"));
  });

  it("leaves a visible or scheduled post alone without the publish scope, the setting or the right", async () => {
    const shown = await visible();
    const planned = await row({ slug: "planned", status: "scheduled", scheduledAt: new Date("2027-03-01") });
    const head = currentHead();
    const versions = await fx.ok(owner, "get_post_history", { id: shown.id });
    const version = versions.versions[0].version;
    const attempts = async (token: string, code: string) => {
      later(120);
      for (const id of [shown.id, planned.id])
        for (const [name, more] of [
          ["save_post", {}],
          ["restore_post_version", { version }],
          ["delete_post", {}],
        ] as const)
          expect(
            await fx.call(token, name, { id, revision: await revision(id), ...more }),
            `${name} ${code}`,
          ).toMatchObject(refused(403, code));
      expect(await fx.call(token, "hide_post", { id: shown.id })).toMatchObject(refused(403, code));
    };
    await attempts(writeOnly, "insufficient_scope");
    expect(await fx.call(writeOnly, "delete_post", shown)).toMatchObject({ scope: "publish" });
    await fx.settings({ publishing: false });
    await attempts(owner, "publishing_off");
    await fx.settings({ publishing: true });
    expect(await fx.call(writer, "save_post", shown)).toMatchObject(refused(403, "forbidden"));
    expect(currentHead()).toBe(head);
    expect((await stored(shown.id)).status).toBe("visible");
    expect((await stored(planned.id)).status).toBe("scheduled");
  });

  it("asks for publish when an older version was visible", async () => {
    const shown = await visible();
    const [first] = (await fx.ok(owner, "get_post_history", { id: shown.id })).versions;
    await fx.ok(owner, "hide_post", { id: shown.id });
    later();
    const head = currentHead();
    const input = { id: shown.id, revision: await revision(shown.id), version: first.version };
    expect(await fx.call(writeOnly, "restore_post_version", input)).toMatchObject({
      ...refused(403, "insufficient_scope"),
      scope: "publish",
    });
    expect(currentHead()).toBe(head);
    expect((await fx.ok(owner, "restore_post_version", input)).status).toBe("visible");
  });

  it("deletes with ID and revision, and brings a visible post back only with publish", async () => {
    const shown = await visible();
    expect(await fx.ok(owner, "delete_post", shown)).toMatchObject({ id: shown.id, deleted: true });
    expect(listFiles()[path("sync-stock")]).toBeUndefined();
    expect(await fx.call(owner, "get_post", { id: shown.id })).toMatchObject(refused(404, "not_found"));
    const head = currentHead();
    expect(await fx.call(writeOnly, "undelete_post", { id: shown.id })).toMatchObject({
      ...refused(403, "insufficient_scope"),
      scope: "publish",
    });
    expect(currentHead()).toBe(head);
    expect((await stored(shown.id)).deletedAt).not.toBeNull();
    expect((await fx.ok(owner, "undelete_post", { id: shown.id })).status).toBe("visible");
    expect(listFiles()[path("sync-stock")]).toContain("draft: false");
  });

  it("deletes and brings back a hidden post without publish", async () => {
    const { id } = await row();
    const saved = await fx.ok(writeOnly, "save_post", { id, revision: await revision(id) });
    await fx.ok(writeOnly, "delete_post", { id, revision: saved.revision });
    expect((await fx.ok(writeOnly, "undelete_post", { id })).status).toBe("hidden");
    expect(listFiles()[path("sync-stock")]).toContain("draft: true");
  });
});

describe("roles", () => {
  it("refuses what the member's role does not have", async () => {
    const { id } = await row();
    const read = await revision(id);
    expect((await fx.ok(viewer, "get_post", { id })).title).toBe("Sync stock");
    for (const [name, input] of [
      ["create_post", { app: "gridora", title: "No" }],
      ["update_post_draft", { id, revision: read, title: "No" }],
      ["save_post", { id, revision: read }],
      ["delete_post", { id, revision: read }],
      ["show_post", { id, revision: read }],
    ] as const)
      expect(await fx.call(viewer, name, input), name).toMatchObject(refused(403, "forbidden"));
    for (const name of ["show_post", "delete_post"])
      expect(await fx.call(writer, name, { id, revision: read }), name).toMatchObject(
        refused(403, "forbidden"),
      );
    const suspended = await fx.token({ role: "editor" });
    await fx.auth.db.update(members).set({ status: "suspended" }).where(eq(members.id, suspended.memberId));
    await expect(fx.call(suspended.token, "list_posts")).rejects.toThrow();
  });
});
