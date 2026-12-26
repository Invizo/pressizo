import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listNotices } from "@studio/core/notifications/notify";
import {
  activityLog,
  apps,
  media,
  members,
  postRevisions,
  posts,
  repoConnection,
  roles,
} from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { listFiles } from "../../../../tools/mock-servers/src/github/github";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { connectRepository } from "../connection";
import { createGithubFixture, MOCK_REPO, TEST_ACTOR, type GithubFixture } from "../testing";
import { actorOf } from "./create";
import { loadHistory, restoreVersion } from "./history";
import { movePost } from "./move";
import { approvePost, MAIL_SUBJECT_SENT_BACK, sendBack, sendForReview, takeBack } from "./review";
import { savePost, takeGithubVersion, type PostDeps } from "./save";
import { makeVisible, schedulePost } from "./visibility";

let fx: GithubFixture;
let deps: PostDeps;
let writerId = "";
const session = (id: string, email: string, perms: string[]): GuardSession => ({
  member: { id, email, name: "Wren Writer", appScope: null },
  role: { id: "r", key: null, name: "R", permissions: perms },
});
let WRITER: GuardSession;
let EDITOR: GuardSession;

beforeAll(async () => {
  fx = await createGithubFixture();
  writerId = await fx.auth.addMember("writer@example.com");
  WRITER = session(writerId, "writer@example.com", ["blog.view", "blog.write"]);
  EDITOR = { ...session(fx.auth.ownerId, "owner@example.com", ["blog.view", "blog.write", "blog.publish"]) };
  deps = {
    db: fx.deps.db,
    timeZone: "Europe/Berlin",
    github: fx.deps,
    store: { get: async () => Buffer.from([]) },
  };
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  fx.auth.mailer.sent.length = 0;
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

async function newPost() {
  const [row] = await fx.deps.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "sync-stock",
      title: "Sync stock",
      description: "How stock stays in step.",
      date: "2027-01-10",
      body: "Hello.\n",
      authorId: writerId,
      authorName: "Wren Writer",
    })
    .returning();
  return row!;
}
const get = async (id: string) => (await fx.deps.db.select().from(posts).where(eq(posts.id, id)))[0]!;

describe("review flow", () => {
  it("a Writer sends a post for review: it is committed, waits, and reviewers are told", async () => {
    const p = await newPost();
    expect(await sendForReview(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject({ ok: true });
    expect((await get(p.id)).status).toBe("in_review");
    expect(listFiles()["src/content/blog/gridora/sync-stock.md"]).toContain("draft: true");
    const notices = await listNotices(fx.deps.db, fx.auth.ownerId);
    expect(notices[0]).toMatchObject({ kind: "post.review_requested", link: `/posts/${p.id}` });
  });

  it("emails the reviewers what waits and where to read it, and not the sender", async () => {
    const p = await newPost();
    expect(await sendForReview(deps, WRITER, actorOf(WRITER), p.id)).toEqual({ ok: true, emailed: true });
    expect(fx.auth.mailer.sent.map((m) => m.to)).toEqual(["owner@example.com"]);
    const mail = fx.auth.mailer.sent[0]!;
    expect(mail.subject).toBe('"Sync stock" is waiting for your review');
    expect(mail.text).toContain('Wren Writer sent the blog post "Sync stock" for Gridora for review.');
    expect(mail.text).toContain(`https://studio.example.com/posts/${p.id}`);
  });

  it("a mail server that is down does not stop the post from waiting for review", async () => {
    const p = await newPost();
    const original = fx.auth.mailer.send.bind(fx.auth.mailer);
    fx.auth.mailer.send = async () => {
      throw new Error("mail is down");
    };
    const sent = await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    fx.auth.mailer.send = original;
    expect(sent).toEqual({ ok: true, emailed: false });
    expect((await get(p.id)).status).toBe("in_review");
    expect((await listNotices(fx.deps.db, fx.auth.ownerId))[0]).toMatchObject({ link: `/posts/${p.id}` });
  });

  it("does not tell a reviewer whose role is limited to other apps", async () => {
    const [role] = await fx.deps.db
      .insert(roles)
      .values({ name: "Stackly editor", permissions: ["blog.view", "blog.publish"], appScope: ["stackly"] })
      .returning();
    const [other] = await fx.deps.db
      .insert(members)
      .values({ email: "stackly-editor@example.com", roleId: role!.id })
      .returning();
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    expect(await listNotices(fx.deps.db, other!.id)).toEqual([]);
    expect(fx.auth.mailer.to("stackly-editor@example.com")).toEqual([]);
  });

  it("refuses to send for review when a check fails, and leaves the post hidden", async () => {
    const p = await newPost();
    await fx.deps.db.update(posts).set({ description: "" }).where(eq(posts.id, p.id));
    expect(await sendForReview(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject({
      ok: false,
      status: 422,
    });
    expect((await get(p.id)).status).toBe("hidden");
  });

  it("send back with a note: hidden again, the note kept, the author emailed and notified", async () => {
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    const note = "Add a screenshot of step 2";
    expect(await sendBack(deps, EDITOR, actorOf(EDITOR), p.id, note)).toMatchObject({
      ok: true,
      emailed: true,
    });
    const row = await get(p.id);
    expect(row).toMatchObject({ status: "hidden", reviewNote: note });
    const mails = fx.auth.mailer.to("writer@example.com");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe(MAIL_SUBJECT_SENT_BACK);
    expect(mails[0]!.text).toContain(note);
    expect(mails[0]!.text).toContain(`/posts/${p.id}`);
    expect((await listNotices(fx.deps.db, writerId))[0]).toMatchObject({ kind: "post.sent_back" });
  });

  it("send back needs a note and the permission", async () => {
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    expect(await sendBack(deps, EDITOR, actorOf(EDITOR), p.id, "  ")).toMatchObject({
      ok: false,
      code: "note_required",
    });
    expect(await sendBack(deps, WRITER, actorOf(WRITER), p.id, "x")).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(await approvePost(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject({ ok: false, status: 403 });
    expect((await get(p.id)).status).toBe("in_review");
  });

  it("approve returns the post to hidden for making visible and tells the author", async () => {
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    expect(await approvePost(deps, EDITOR, actorOf(EDITOR), p.id)).toMatchObject({ ok: true });
    expect((await get(p.id)).status).toBe("hidden");
    expect((await listNotices(fx.deps.db, writerId))[0]).toMatchObject({ kind: "post.approved" });
    expect(fx.auth.mailer.to("writer@example.com")).toHaveLength(1);
  });

  it("still sends back when the mail server fails, and says the email did not go", async () => {
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    const failing: PostDeps = {
      ...deps,
      github: {
        ...fx.deps,
        mailer: {
          send: async () => {
            throw new Error("down");
          },
        },
      },
    };
    expect(await sendBack(failing, EDITOR, actorOf(EDITOR), p.id, "Fix it")).toMatchObject({
      ok: true,
      emailed: false,
    });
    expect((await get(p.id)).status).toBe("hidden");
  });

  it("a waiting post cannot be saved, restored, moved or replaced by its Writer, but by someone who may publish", async () => {
    const p = await newPost();
    await savePost(deps, WRITER, actorOf(WRITER), p.id);
    await fx.deps.db.update(posts).set({ draftBody: "Second text.\n" }).where(eq(posts.id, p.id));
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    const history = await loadHistory(deps, WRITER, p.id);
    const oldest = history.ok ? history.revisions.at(-1)!.sha : "";
    const before = await get(p.id);
    const refused = { ok: false, status: 409, code: "in_review" };
    expect(await savePost(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject(refused);
    expect(await restoreVersion(deps, WRITER, actorOf(WRITER), p.id, oldest)).toMatchObject(refused);
    expect(await takeGithubVersion(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject(refused);
    await fx.deps.db
      .insert(apps)
      .values({ slug: "syncflow", name: "Syncflow", inSite: true, blogEnabled: true });
    expect(await movePost(deps, WRITER, actorOf(WRITER), p.id, "syncflow")).toMatchObject(refused);
    expect(await get(p.id)).toEqual(before);

    expect(await restoreVersion(deps, EDITOR, actorOf(EDITOR), p.id, oldest)).toMatchObject({ ok: true });
    expect(await get(p.id)).toMatchObject({ status: "in_review", body: "Hello.\n" });
  });

  it("the Writer takes a waiting post back: hidden again, open for changes, and in the activity log", async () => {
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    const reader = session(writerId, "writer@example.com", ["blog.view"]);
    expect(await takeBack(deps, reader, actorOf(reader), p.id)).toMatchObject({ ok: false, status: 403 });
    const scoped = { ...WRITER, member: { ...WRITER.member, appScope: ["other"] } };
    expect(await takeBack(deps, scoped, actorOf(scoped), p.id)).toMatchObject({ ok: false, status: 404 });

    expect(await takeBack(deps, WRITER, actorOf(WRITER), p.id)).toEqual({ ok: true });
    expect((await get(p.id)).status).toBe("hidden");
    expect(await savePost(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject({ ok: true });
    const log = await fx.deps.db.select().from(activityLog).where(eq(activityLog.targetId, p.id));
    expect(log.map((l) => l.action)).toContain("post.taken_back");
    expect(await takeBack(deps, WRITER, actorOf(WRITER), p.id)).toMatchObject({
      ok: false,
      status: 409,
      code: "wrong_status",
    });
  });

  it("text the reviewer has not read does not go out from a page opened before it was taken back", async () => {
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    const read = (await get(p.id)).updatedAt.toISOString();
    await takeBack(deps, WRITER, actorOf(WRITER), p.id);
    await fx.deps.db.update(posts).set({ draftBody: "Nobody read this.\n" }).where(eq(posts.id, p.id));
    const changed = { ok: false, status: 409, code: "changed_since" };
    const editor = actorOf(EDITOR);
    expect(await makeVisible(deps, EDITOR, editor, p.id, read)).toMatchObject(changed);
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    expect(await makeVisible(deps, EDITOR, editor, p.id, read)).toMatchObject(changed);
    expect(await schedulePost(deps, EDITOR, editor, p.id, "2099-01-01T09:00", read)).toMatchObject(changed);
    expect(await approvePost(deps, EDITOR, editor, p.id, read)).toMatchObject(changed);
    expect((await get(p.id)).status).toBe("in_review");

    const now = (await get(p.id)).updatedAt.toISOString();
    expect(await makeVisible(deps, EDITOR, editor, p.id, now)).toMatchObject({ ok: true });
  });

  it("a post outside the reviewer's apps is a 404", async () => {
    const p = await newPost();
    await sendForReview(deps, WRITER, actorOf(WRITER), p.id);
    const scoped = { ...EDITOR, member: { ...EDITOR.member, appScope: ["other"] } };
    expect(await sendBack(deps, scoped, actorOf(scoped), p.id, "x")).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});
