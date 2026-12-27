import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  apps,
  notifications,
  posts,
  postSites,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { desc, eq } from "drizzle-orm";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { scheduleSocialPost } from "./approval";
import { listCalendar, moveSocialPost } from "./calendar";
import { saveSocialPost } from "./posts";
import { createPublishFixture, type PublishFixture } from "./testing";

let fx: PublishFixture;
let editor: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let viewer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let writer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
const ZONE = "Europe/Berlin";
// December 2026 as a month view shows it: Monday 30 November to Sunday 3 January.
const RANGE = { from: new Date("2026-11-29T23:00:00.000Z"), to: new Date("2027-01-03T23:00:00.000Z") };

beforeAll(async () => {
  fx = await createPublishFixture();
  editor = await fx.memberWithRole("editor@example.com", "editor");
  viewer = await fx.memberWithRole("viewer@example.com", "viewer");
  writer = await fx.memberWithRole("writer@example.com", "writer");
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(posts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(notifications);
  fx.auth.clock.now = new Date("2026-12-14T07:00:00.000Z");
});

async function social(by: typeof editor, accounts: string[], at: Date, text: string) {
  const saved = await saveSocialPost(fx.publish, by, {
    mainText: text,
    link: null,
    mediaIds: [],
    variants: {},
    accountIds: accounts,
  });
  if (!saved.ok) throw new Error(saved.message);
  const q = await scheduleSocialPost(fx.publish, by, saved.id, { at });
  if (!q.ok) throw new Error(q.message);
  return saved.id;
}

async function blog(
  app: string,
  title: string,
  status: "scheduled" | "visible" | "in_review" | "failed" | "hidden",
  at: Date | null,
  date = "2026-12-01",
) {
  const [row] = await fx.auth.db
    .insert(posts)
    .values({
      appSlug: app,
      slug: title.toLowerCase().replace(/\W+/g, "-"),
      title,
      status,
      scheduledAt: at,
      date,
      authorName: "Owner",
    })
    .returning({ id: posts.id });
  return row!.id;
}

const list = (session: GuardSession, filters = {}) =>
  listCalendar(fx.publish, session, { ...RANGE, zone: ZONE, ...filters });

describe("calendar items", () => {
  it("shows scheduled, published, waiting and failed blog and social posts together, in the workspace time zone", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const sId = await social(editor, [x], new Date("2026-12-22T08:00:00.000Z"), "Release notes");
    await social(writer, [x], new Date("2026-12-23T08:00:00.000Z"), "Needs a look");
    await blog("gridora", "Scheduled blog", "scheduled", new Date("2026-12-24T09:00:00.000Z"));
    await blog("gridora", "Live blog", "visible", null, "2026-12-10");
    await blog("gridora", "Failing blog", "failed", new Date("2026-12-11T09:00:00.000Z"));
    await blog("gridora", "Review blog", "in_review", null, "2026-12-12");
    await blog("gridora", "Hidden blog", "hidden", null, "2026-12-13");
    await fx.auth.db
      .update(socialPosts)
      .set({ status: "failed" })
      .where(eq(socialPosts.mainText, "Needs a look"));
    const items = await list(editor);
    const byTitle = Object.fromEntries(items.map((i) => [i.title, i]));
    expect(Object.keys(byTitle).sort()).toEqual(
      ["Failing blog", "Live blog", "Needs a look", "Release notes", "Review blog", "Scheduled blog"].sort(),
    );
    expect(byTitle["Release notes"]).toMatchObject({
      kind: "social",
      id: sId,
      status: "scheduled",
      day: "2026-12-22",
      time: "09:00",
      networks: ["x"],
      apps: ["gridora"],
    });
    expect(byTitle["Needs a look"]).toMatchObject({ status: "failed" });
    expect(byTitle["Scheduled blog"]).toMatchObject({
      kind: "blog",
      status: "scheduled",
      day: "2026-12-24",
      time: "10:00",
    });
    expect(byTitle["Live blog"]).toMatchObject({ status: "published", day: "2026-12-10", time: null });
    expect(byTitle["Review blog"]).toMatchObject({ status: "waiting", day: "2026-12-12" });
    expect(byTitle["Failing blog"]).toMatchObject({ status: "failed" });
    expect(items.map((i) => i.at.getTime())).toEqual(
      [...items.map((i) => i.at.getTime())].sort((a, b) => a - b),
    );
  });

  it("leaves out items outside the range and drafts", async () => {
    const x = await fx.connect("x", ["gridora"]);
    await social(editor, [x], new Date("2027-02-02T08:00:00.000Z"), "February");
    await saveSocialPost(fx.publish, editor, {
      mainText: "Only a draft",
      link: null,
      mediaIds: [],
      variants: {},
      accountIds: [x],
    });
    expect(await list(editor)).toEqual([]);
  });

  it("filters to Gridora: its blog posts and social posts on Gridora accounts only", async () => {
    const gx = await fx.connect("x", ["gridora"]);
    const sl = await fx.connect("linkedin", ["stackly"]);
    await social(editor, [gx], new Date("2026-12-22T08:00:00.000Z"), "Gridora social");
    await social(editor, [sl], new Date("2026-12-22T09:00:00.000Z"), "Stackly social");
    await blog("gridora", "Gridora blog", "scheduled", new Date("2026-12-23T09:00:00.000Z"));
    await blog("stackly", "Stackly blog", "scheduled", new Date("2026-12-23T09:00:00.000Z"));
    const items = await list(editor, { app: "gridora" });
    expect(items.map((i) => i.title).sort()).toEqual(["Gridora blog", "Gridora social"]);
  });

  it("shows a post on each of its websites, at the date it has there", async () => {
    const both = await blog("gridora", "On both", "visible", null, "2026-12-10");
    const later = await blog("gridora", "Out next month there", "visible", null, "2026-12-11");
    const timed = await blog("gridora", "Timed", "scheduled", new Date("2026-12-24T09:00:00.000Z"));
    await fx.auth.db.insert(postSites).values([
      { postId: both, appSlug: "stackly", slug: "both", date: "2026-12-20" },
      { postId: later, appSlug: "stackly", slug: "later", date: "2027-02-01" },
      { postId: timed, appSlug: "stackly", slug: "timed", date: "2026-12-02" },
    ]);
    const days = (items: { title: string; day: string }[]) => items.map((i) => [i.title, i.day]);
    expect(days(await list(fx.ownerGuard, { app: "stackly" }))).toEqual([
      ["On both", "2026-12-20"],
      ["Timed", "2026-12-24"],
    ]);
    const all = await list(fx.ownerGuard);
    expect(days(all)).toEqual([
      ["On both", "2026-12-10"],
      ["Out next month there", "2026-12-11"],
      ["Timed", "2026-12-24"],
    ]);
    expect(all[0]).toMatchObject({ apps: ["gridora", "stackly"], otherSites: 0 });

    const gridoraOnly = await fx.memberWithRole("one-site@example.com", "editor", ["gridora"]);
    expect(await list(gridoraOnly, { app: "stackly" })).toEqual([]);
    expect((await list(gridoraOnly))[0]).toMatchObject({ apps: ["gridora"], otherSites: 1 });
  });

  it("filters by network (blog posts have none) and by status", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const li = await fx.connect("linkedin", ["gridora"]);
    await social(editor, [x], new Date("2026-12-22T08:00:00.000Z"), "On X");
    await social(editor, [li], new Date("2026-12-22T09:00:00.000Z"), "On LinkedIn");
    await blog("gridora", "A blog", "scheduled", new Date("2026-12-23T09:00:00.000Z"));
    expect((await list(editor, { network: "x" })).map((i) => i.title)).toEqual(["On X"]);
    expect((await list(editor, { status: "published" })).map((i) => i.title)).toEqual([]);
    expect((await list(editor, { status: "scheduled" })).length).toBe(3);
  });

  it("limits a scoped member to their apps, and hides a post that also touches another app's account", async () => {
    const gx = await fx.connect("x", ["gridora"]);
    const sl = await fx.connect("linkedin", ["stackly"]);
    await social(editor, [gx], new Date("2026-12-22T08:00:00.000Z"), "Gridora only");
    await social(editor, [gx, sl], new Date("2026-12-22T09:00:00.000Z"), "Both apps");
    await blog("stackly", "Stackly blog", "scheduled", new Date("2026-12-23T09:00:00.000Z"));
    await blog("gridora", "Gridora blog", "scheduled", new Date("2026-12-23T09:00:00.000Z"));
    const scoped = await fx.memberWithRole("scoped-cal@example.com", "editor", ["gridora"]);
    expect((await list(scoped)).map((i) => i.title).sort()).toEqual(["Gridora blog", "Gridora only"]);
  });

  it("marks who may move what: scheduled items for people who may schedule, never published ones", async () => {
    const x = await fx.connect("x", ["gridora"]);
    await social(editor, [x], new Date("2026-12-22T08:00:00.000Z"), "Queued");
    await blog("gridora", "Scheduled blog", "scheduled", new Date("2026-12-24T09:00:00.000Z"));
    await blog("gridora", "Live blog", "visible", null, "2026-12-10");
    const asEditor = await list(editor);
    expect(Object.fromEntries(asEditor.map((i) => [i.title, i.canMove]))).toEqual({
      Queued: true,
      "Scheduled blog": true,
      "Live blog": false,
    });
    // A Viewer sees blog posts only (no social permission) and can move nothing.
    const asViewer = await list(viewer);
    expect(asViewer.map((i) => i.title).sort()).toEqual(["Live blog", "Scheduled blog"]);
    expect(asViewer.every((i) => !i.canMove)).toBe(true);
  });

  it("shows a member with no blog or social permission nothing", async () => {
    const none = { ...viewer, role: { ...viewer.role, permissions: [] } };
    expect(await list(none)).toEqual([]);
  });
});

describe("moving a social post on the calendar", () => {
  const move = (session: typeof editor, id: string, day: string, time?: string) =>
    moveSocialPost(fx.publish, session, id, { day, time, zone: ZONE });

  it("an Editor drags a scheduled post from Tuesday to Friday: same time, logged", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const id = await social(editor, [x], new Date("2026-12-22T08:00:00.000Z"), "Tuesday post"); // Tue 09:00
    const r = await move(editor, id, "2026-12-25");
    expect(r).toMatchObject({ ok: true, status: "queued" });
    const [row] = await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, id));
    expect(row!.scheduledAt!.toISOString()).toBe("2026-12-25T08:00:00.000Z");
    const [entry] = await fx.auth.db.select().from(activityLog).orderBy(desc(activityLog.id)).limit(1);
    expect(entry).toMatchObject({
      action: "social.rescheduled",
      targetId: id,
      actorEmail: "editor@example.com",
    });
    const [d] = await fx.auth.db.select().from(socialDeliveries).where(eq(socialDeliveries.socialPostId, id));
    expect(d!.nextAttemptAt!.toISOString()).toBe("2026-12-25T08:00:00.000Z");
  });

  it("a time can be chosen too (the keyboard path)", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const id = await social(editor, [x], new Date("2026-12-22T08:00:00.000Z"), "Tuesday post");
    expect(await move(editor, id, "2026-12-23", "17:00")).toMatchObject({ ok: true });
    const [row] = await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, id));
    expect(row!.scheduledAt!.toISOString()).toBe("2026-12-23T16:00:00.000Z");
  });

  it("applies the scheduling checks: not into the past, not a made-up time, not a post being sent or already out", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const id = await social(editor, [x], new Date("2026-12-22T08:00:00.000Z"), "Tuesday post");
    expect(await move(editor, id, "2026-12-10")).toMatchObject({ ok: false, code: "past_time" });
    expect(await move(editor, id, "2027-03-28", "02:30")).toMatchObject({ ok: false, code: "bad_time" });
    expect(await move(editor, id, "2026-02-31")).toMatchObject({ ok: false, code: "bad_time" });
    await fx.auth.db.update(socialPosts).set({ status: "publishing" }).where(eq(socialPosts.id, id));
    expect(await move(editor, id, "2026-12-25")).toMatchObject({ ok: false, code: "being_sent" });
    await fx.auth.db.update(socialPosts).set({ status: "published" }).where(eq(socialPosts.id, id));
    expect(await move(editor, id, "2026-12-25")).toMatchObject({ ok: false, code: "not_movable" });
  });

  it("a Viewer cannot move anything, and the post stays where it was", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const id = await social(editor, [x], new Date("2026-12-22T08:00:00.000Z"), "Tuesday post");
    expect(await move(viewer, id, "2026-12-25")).toMatchObject({ ok: false, status: 403 });
    const [row] = await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, id));
    expect(row!.scheduledAt!.toISOString()).toBe("2026-12-22T08:00:00.000Z");
  });

  it("a Writer can move their own waiting post but not a queued one", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const waiting = await social(writer, [x], new Date("2026-12-22T08:00:00.000Z"), "Writer post");
    expect(await move(writer, waiting, "2026-12-24")).toMatchObject({ ok: true, status: "waiting_approval" });
    const queued = await social(editor, [x], new Date("2026-12-22T10:00:00.000Z"), "Editor post");
    expect(await move(writer, queued, "2026-12-24")).toMatchObject({ ok: false, status: 403 });
  });
});
