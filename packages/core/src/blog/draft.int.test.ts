import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activityLog, apps, ideas, posts } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { editorState, saveDraft } from "./draft";
import { getPost, listPosts } from "./list";

let fx: AuthFixture;
let id = "";
const session = (appScope: string[] | null): GuardSession => ({
  member: { id: "m", email: "a@example.com", name: "A", appScope },
  role: { id: "r", key: null, name: "R", permissions: ["blog.write"] },
});

beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values({ slug: "gridora", name: "Gridora", blogEnabled: true });
  const [row] = await fx.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "p",
      title: "Saved title",
      body: "Saved body\n",
      date: "2027-01-05",
      fileSha: "on-github",
    })
    .returning({ id: posts.id });
  id = row!.id;
});
afterAll(() => fx.close());

describe("autosave", () => {
  it("opens with the saved text before any autosave", async () => {
    const state = editorState((await getPost(fx.db, session(null), id))!);
    expect(state).toMatchObject({ body: "Saved body\n", hasDraft: false, autosavedAt: null });
    expect(state.fields.title).toBe("Saved title");
  });

  it("reopens with the text as of the last autosave and says when it was saved", async () => {
    const when = new Date("2027-01-10T09:01:00Z");
    const res = await saveDraft(
      fx.db,
      session(null),
      id,
      { body: "Typed for a minute", fields: { title: "New title" } },
      when,
    );
    expect(res).toMatchObject({ ok: true });
    const state = editorState((await getPost(fx.db, session(null), id))!);
    expect(state.body).toBe("Typed for a minute");
    expect(state.fields.title).toBe("New title");
    expect(state.fields.slug).toBe("p");
    expect(state.autosavedAt?.toISOString()).toBe(when.toISOString());
    expect(state.hasDraft).toBe(true);
  });

  it("does not touch the saved post, and drops unknown fields and wrong types", async () => {
    await saveDraft(fx.db, session(null), id, {
      body: "x",
      fields: { title: 5, status: "visible", tags: ["a", 3] },
    });
    const row = (await getPost(fx.db, session(null), id))!;
    expect(row.body).toBe("Saved body\n");
    expect(row.status).toBe("hidden");
    expect(editorState(row).fields.title).toBe("Saved title");
    expect(editorState(row).fields.tags).toEqual(["a"]);
  });

  it("keeps the text of a post that waits for review from everyone who may not publish", async () => {
    const [row] = await fx.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "waiting",
        title: "Waiting",
        body: "Sent text\n",
        date: "2027-01-05",
        fileSha: "on-github",
        status: "in_review",
      })
      .returning({ id: posts.id });
    const change = { body: "Changed after sending", fields: { title: "Other title" } };
    expect(await saveDraft(fx.db, session(null), row!.id, change)).toMatchObject({
      ok: false,
      status: 409,
      code: "in_review",
    });
    expect(editorState((await getPost(fx.db, session(null), row!.id))!)).toMatchObject({
      body: "Sent text\n",
      hasDraft: false,
    });

    const reviewer = session(null);
    reviewer.role.permissions = ["blog.write", "blog.publish"];
    expect(await saveDraft(fx.db, reviewer, row!.id, change)).toMatchObject({ ok: true });
  });

  it("answers 404 for a post outside the member's apps and refuses a missing or huge body", async () => {
    expect(await saveDraft(fx.db, session(["other"]), id, { body: "x", fields: {} })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await saveDraft(fx.db, session(null), id, { body: 3, fields: {} })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await saveDraft(fx.db, session(null), id, { body: "x".repeat(400_001), fields: {} }),
    ).toMatchObject({ ok: false, status: 413 });
  });
});

describe("a post that was never saved to GitHub", () => {
  let member = "";
  const writer = (appScope: string[] | null): GuardSession => ({
    member: { id: member, email: "w@example.com", name: "Wren", appScope },
    role: { id: "r", key: null, name: "Writer", permissions: ["blog.view", "blog.write"] },
  });
  let opened = 0;
  const blank = async () => {
    const [row] = await fx.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: `post-${++opened}`,
        title: "",
        date: "2027-01-05",
        authorId: member,
      })
      .returning({ id: posts.id });
    return row!.id;
  };
  const stored = async (postId: string) => (await fx.db.select().from(posts).where(eq(posts.id, postId)))[0]!;

  beforeAll(async () => {
    member = await fx.addMember("w@example.com");
    await fx.db.insert(apps).values([
      { slug: "odoosync", name: "OdooSync", blogEnabled: true },
      { slug: "quiet", name: "Quiet", blogEnabled: false },
    ]);
  });

  it("stays out of the list until something is typed, then shows the title it has now", async () => {
    const postId = await blank();
    const titles = async () => (await listPosts(fx.db, writer(null), {})).items.map((p) => p.title);
    expect(await titles()).not.toContain("");
    const fields = { title: "Sync stock levels", slug: "sync-stock-levels" };
    expect(await saveDraft(fx.db, writer(null), postId, { body: "", fields })).toMatchObject({ ok: true });
    expect(await titles()).toContain("Sync stock levels");
    expect(await stored(postId)).toMatchObject({ slug: "sync-stock-levels", title: "Sync stock levels" });
  });

  it("writes one line to Activity when the member starts typing, not for each autosave", async () => {
    const postId = await blank();
    const log = () => fx.db.select().from(activityLog).where(eq(activityLog.targetId, postId));
    expect(await log()).toEqual([]);
    await saveDraft(fx.db, writer(null), postId, { body: "a", fields: { title: "Started" } });
    await saveDraft(fx.db, writer(null), postId, { body: "ab", fields: { title: "Started" } });
    expect(await log()).toMatchObject([
      { action: "post.created", memberId: member, targetLabel: "Started", appSlug: "gridora" },
    ]);
  });

  it("moves to another app, with an address that is free there", async () => {
    await fx.db
      .insert(posts)
      .values({ appSlug: "odoosync", slug: "moving", title: "Other", date: "2027-01-01" });
    const postId = await blank();
    const fields = { title: "Moving", slug: "moving" };
    const res = await saveDraft(fx.db, writer(null), postId, { body: "x", fields, app: "odoosync" });
    expect(res).toMatchObject({ ok: true });
    expect(await stored(postId)).toMatchObject({ appSlug: "odoosync", slug: "moving-2" });
  });

  it("does not move to an app outside the member's apps or with the blog off, and keeps its text", async () => {
    const postId = await blank();
    const input = { body: "x", fields: { title: "Stays" } };
    for (const [scope, app] of [
      [["gridora"], "odoosync"],
      [null, "quiet"],
      [null, "nowhere"],
    ] as const) {
      const session = writer(scope ? [...scope] : null);
      expect(await saveDraft(fx.db, session, postId, { ...input, app })).toMatchObject({
        ok: false,
        status: 404,
      });
    }
    expect(await stored(postId)).toMatchObject({ appSlug: "gridora", draftBody: null });
  });

  it("is not moved by an autosave once on GitHub, and takes its content plan idea along before that", async () => {
    const input = { body: "x", fields: {}, app: "odoosync" };
    expect(await saveDraft(fx.db, writer(null), id, input)).toMatchObject({ ok: false, status: 409 });
    const postId = await blank();
    await fx.db.insert(ideas).values({ text: "Idea", appSlug: "gridora", postId });
    expect(await saveDraft(fx.db, writer(null), postId, input)).toMatchObject({ ok: true });
    const [idea] = await fx.db.select().from(ideas).where(eq(ideas.postId, postId));
    expect(idea?.appSlug).toBe("odoosync");
  });
});
