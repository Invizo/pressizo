import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, docs, ideas, posts, socialAccounts, socialPosts, writingSkills } from "@studio/core/db/schema";
import { changeTable } from "@studio/core/docs/table/change";
import { addRows } from "@studio/core/docs/table/rows";
import { createTable } from "@studio/core/docs/table/tables";
import { listCalendar } from "@studio/networks/publishing/calendar";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let owner: string;
let writer: string;
let reader: string;
let viewer: string;
let gridora: string;
beforeAll(async () => {
  fx = await createStudioFixture();
  await fx.auth.db.update(apps).set({ blogEnabled: true });
  owner = (await fx.token()).token;
  writer = (await fx.token({ role: "writer" })).token;
  reader = (await fx.token({ scopes: ["read"] })).token;
  viewer = (await fx.token({ role: "viewer" })).token;
  gridora = (await fx.token({ role: "editor", memberApps: ["gridora"] })).token;
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  const { db } = fx.auth;
  await db.delete(ideas);
  await db.delete(writingSkills);
  await db.delete(docs);
  await db.delete(posts);
  await db.delete(socialPosts);
  await db.delete(socialAccounts);
  fx.auth.clock.now = new Date("2027-01-10T10:00:00.000Z");
});

const refused = async (token: string, name: string, input: unknown) => {
  const result = await fx.call(token, name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { status: result.status, code: result.error.code, scope: result.scope };
};
const ids = (list: Record<string, unknown>) => (list.items as { id: string }[]).map((i) => i.id);

describe("calendar for tools", () => {
  it("lists the blog and social posts of a run of days as the calendar page does", async () => {
    const x = await fx.connect("x", ["gridora", "stackly"]);
    const other = await fx.connect("linkedin", ["stackly"]);
    const queue = async (accountId: string, at: string) => {
      const { id } = await fx.ok(owner, "create_social_post", { text: "Hello", accountIds: [accountId] });
      await fx.ok(owner, "queue_social_post", { id, at });
      return id as string;
    };
    const social = await queue(x, "2027-01-31T23:30");
    const hidden = await queue(other, "2027-01-20T09:00");
    await queue(x, "2027-02-01T00:30");
    const [blog] = await fx.auth.db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "grid-news",
        title: "Grid news",
        date: "2027-01-15",
        status: "visible",
      })
      .returning();

    const range = { from: "2027-01-01", to: "2027-01-31" };
    const list = await fx.ok(owner, "list_calendar", range);
    const service = await listCalendar(fx.publish, fx.ownerGuard, {
      from: new Date("2026-12-31T23:00:00.000Z"),
      to: new Date("2027-01-31T23:00:00.000Z"),
      zone: "Europe/Berlin",
    });
    expect(ids(list)).toEqual(service.map((i) => i.id));
    expect(ids(list)).toEqual([blog!.id, hidden, social]);
    expect(list.items[2]).toMatchObject({
      kind: "social",
      day: "2027-01-31",
      time: "23:30",
      networks: ["x"],
    });

    const page = await fx.ok(owner, "list_calendar", { ...range, limit: 2 });
    const rest = await fx.ok(owner, "list_calendar", { ...range, limit: 2, cursor: page.nextCursor });
    expect([...ids(page), ...ids(rest)]).toEqual(ids(list));

    const scoped = await fx.ok(gridora, "list_calendar", range);
    expect(ids(scoped)).toEqual([blog!.id, social]);
    expect(JSON.stringify(scoped)).not.toMatch(/stackly/i);
    expect(await refused(gridora, "list_calendar", { ...range, app: "stackly" })).toMatchObject({
      status: 404,
    });
  });

  it("adds the rows of tables when a tool asks for them, and only then", async () => {
    const { db } = fx.auth;
    const made = await createTable(db, fx.ownerGuard, {
      title: "Events",
      columns: [{ id: "day00001", kind: "date", name: "Day" }],
    });
    if (!made.ok) throw new Error(made.message);
    const rows = await addRows(
      db,
      fx.ownerGuard,
      made.id,
      [
        { title: "Fair", values: { day00001: "2027-01-31" } },
        { title: "Later", values: { day00001: "2027-02-01" } },
      ],
      { today: "2027-01-10" },
    );
    if (!rows.ok) throw new Error(rows.message);
    await changeTable(db, fx.ownerGuard, made.id, { do: "show_in_calendar", column: "day00001" });
    const [blog] = await db
      .insert(posts)
      .values({
        appSlug: "gridora",
        slug: "grid-news",
        title: "Grid news",
        date: "2027-01-15",
        status: "visible",
      })
      .returning();
    const range = { from: "2027-01-01", to: "2027-01-31" };

    // A tool from before knows blog and social posts only.
    const plain = await fx.ok(owner, "list_calendar", range);
    expect(ids(plain)).toEqual([blog!.id]);
    expect(plain.items[0]).not.toHaveProperty("table");

    const docsToken = (await fx.token({ scopes: ["read", "docs"] })).token;
    const all = await fx.ok(docsToken, "list_calendar", { ...range, also: ["rows"] });
    expect(ids(all)).toEqual([blog!.id, rows.ids[0]]);
    expect(all.items[1]).toEqual({
      kind: "row",
      id: rows.ids[0],
      title: "Fair",
      day: "2027-01-31",
      time: null,
      at: "2027-01-30T23:00:00.000Z",
      status: null,
      statusLabel: null,
      apps: [],
      networks: [],
      table: { id: made.id, title: "Events" },
    });
    const first = await fx.ok(docsToken, "list_calendar", { ...range, also: ["rows"], limit: 1 });
    const second = await fx.ok(docsToken, "list_calendar", {
      ...range,
      also: ["rows"],
      limit: 1,
      cursor: first.nextCursor,
    });
    expect([...ids(first), ...ids(second)]).toEqual(ids(all));

    // A row has no app, network or status, so a filter for one of them leaves it out.
    const filtered = { ...range, also: ["rows"], app: "gridora" };
    expect(ids(await fx.ok(docsToken, "list_calendar", filtered))).toEqual([blog!.id]);
    // Without the scope for docs a tool is not told about them.
    expect(ids(await fx.ok(reader, "list_calendar", { ...range, also: ["rows"] }))).toEqual([blog!.id]);
  });

  it("refuses days that are not real, the wrong way round or too many", async () => {
    for (const [from, to] of [
      ["2027-02-30", "2027-03-01"],
      ["2027-02-02", "2027-02-01"],
      ["2027-01-01", "2027-12-31"],
    ])
      expect(await refused(owner, "list_calendar", { from, to })).toMatchObject({
        status: 400,
        code: "bad_range",
      });
  });
});

describe("ideas for tools", () => {
  // Next year, so that these dates never lie in the past.
  const month = `${new Date().getUTCFullYear() + 1}-03`;
  const day = `${month}-14`;

  it("creates, lists, changes and deletes an idea", async () => {
    const made = await fx.ok(writer, "create_idea", {
      text: "Show the **new** grid",
      app: "gridora",
      topics: ["release"],
      plannedFor: month,
    });
    expect(JSON.stringify(made)).not.toContain("grid");
    const [item] = (await fx.ok(writer, "list_ideas", { app: "gridora" })).items;
    expect(item).toMatchObject({
      id: made.id,
      text: "Show the **new** grid",
      kind: "both",
      app: "gridora",
      topics: ["release"],
      plannedFor: month,
      revision: made.revision,
    });

    const changed = await fx.ok(writer, "update_idea", {
      id: made.id,
      revision: made.revision,
      plannedFor: day,
    });
    expect((await fx.ok(writer, "list_ideas")).items[0]).toMatchObject({
      text: "Show the **new** grid",
      topics: ["release"],
      plannedFor: day,
    });
    expect(changed.revision).not.toBe(made.revision);
    expect(
      await refused(writer, "update_idea", { id: made.id, revision: made.revision, text: "Older" }),
    ).toMatchObject({ status: 409, code: "conflict" });

    await fx.ok(writer, "delete_idea", { id: made.id });
    expect(await fx.auth.db.select().from(ideas)).toHaveLength(0);
  });

  it("refuses a month or day that has passed", async () => {
    const past = { status: 400, code: "planned_past" };
    expect(await refused(writer, "create_idea", { text: "Late", plannedFor: "2025-03" })).toMatchObject(past);
    const made = await fx.ok(writer, "create_idea", { text: "On time", plannedFor: month });
    const move = { id: made.id, revision: made.revision, plannedFor: "2025-03-14" };
    expect(await refused(writer, "update_idea", move)).toMatchObject(past);
    expect(
      (await fx.ok(writer, "list_ideas")).items.map((i: { plannedFor: string }) => i.plannedFor),
    ).toEqual([month]);
  });

  it("turns an idea into a hidden blog draft and a social draft, once", async () => {
    const x = await fx.connect("x");
    const { id } = await fx.ok(writer, "create_idea", { text: "The grid is faster", app: "gridora" });
    const blog = await fx.ok(writer, "idea_to_blog_draft", {
      id,
      draft: { title: "A faster grid", description: "What changed.", body: "It is **faster**." },
    });
    expect(blog).toMatchObject({ alreadyThere: false });
    const [post] = await fx.auth.db.select().from(posts).where(eq(posts.id, blog.postId));
    expect(post).toMatchObject({ title: "A faster grid", appSlug: "gridora", body: "It is **faster**.\n" });
    expect(["visible", "scheduled"]).not.toContain(post!.status);
    expect(await fx.ok(writer, "idea_to_blog_draft", { id })).toMatchObject({
      postId: blog.postId,
      alreadyThere: true,
    });

    const social = await fx.ok(writer, "idea_to_social_draft", {
      id,
      draft: { text: "Faster now", accountIds: [x] },
    });
    const [stored] = await fx.auth.db.select().from(socialPosts);
    expect(stored).toMatchObject({ id: social.socialPostId, status: "draft", mainText: "Faster now" });
    expect((await fx.ok(writer, "list_ideas")).items[0]).toMatchObject({
      postId: blog.postId,
      socialPostId: social.socialPostId,
    });
  });

  it("keeps another app's ideas from a member limited to one app", async () => {
    const theirs = await fx.ok(owner, "create_idea", { text: "Stackly plan", app: "stackly" });
    const own = await fx.ok(owner, "create_idea", { text: "Gridora plan", app: "gridora" });
    const list = await fx.ok(gridora, "list_ideas");
    expect(ids(list)).toEqual([own.id]);
    expect(JSON.stringify(list)).not.toMatch(/stackly/i);
    const { id, revision } = theirs;
    for (const [name, input] of [
      ["update_idea", { id, revision, text: "Mine" }],
      ["delete_idea", { id }],
      ["idea_to_blog_draft", { id }],
      ["idea_to_social_draft", { id }],
    ] as const)
      expect(await refused(gridora, name, input)).toMatchObject({ status: 404, code: "not_found" });
    expect(await refused(gridora, "list_ideas", { app: "stackly" })).toMatchObject({ status: 404 });
  });
});

describe("writing skills for tools", () => {
  it("creates, lists, changes and deletes a writing skill", async () => {
    const made = await fx.ok(writer, "create_writing_skill", {
      name: "Release note",
      instructions: "Short sentences.",
      kind: "blog",
      app: "gridora",
    });
    const forAll = await fx.ok(owner, "create_writing_skill", { name: "Tone", instructions: "Plain words." });
    const list = await fx.ok(writer, "list_writing_skills", { app: "gridora" });
    expect(ids(list).sort()).toEqual([made.id, forAll.id].sort());
    expect(ids(await fx.ok(writer, "list_writing_skills", { app: "stackly" }))).toEqual([forAll.id]);
    const changed = await fx.ok(writer, "update_writing_skill", {
      id: made.id,
      revision: made.revision,
      instructions: "Short sentences. No jargon.",
    });
    expect(
      await refused(writer, "update_writing_skill", { id: made.id, revision: made.revision, name: "Other" }),
    ).toMatchObject({ status: 409, code: "conflict" });
    const [row] = await fx.auth.db.select().from(writingSkills).where(eq(writingSkills.id, made.id));
    expect(row).toMatchObject({ name: "Release note", instructions: "Short sentences. No jargon." });
    expect(changed.id).toBe(made.id);
    await fx.ok(writer, "delete_writing_skill", { id: made.id });
    expect(await fx.auth.db.select().from(writingSkills)).toHaveLength(1);
  });

  it("answers 404 for another app's skill", async () => {
    const { id, revision } = await fx.ok(owner, "create_writing_skill", {
      name: "Stackly tone",
      instructions: "Formal.",
      app: "stackly",
    });
    expect(ids(await fx.ok(gridora, "list_writing_skills"))).toEqual([]);
    expect(await refused(gridora, "update_writing_skill", { id, revision, name: "Mine" })).toMatchObject({
      status: 404,
    });
    expect(await refused(gridora, "delete_writing_skill", { id })).toMatchObject({ status: 404 });
  });
});

describe("the plan's permissions", () => {
  it("lets a Viewer see the calendar's blog posts and nothing else of the plan", async () => {
    await fx.ok(viewer, "list_calendar", { from: "2027-01-01", to: "2027-01-31" });
    for (const name of ["list_ideas", "create_idea", "list_writing_skills", "idea_to_blog_draft"])
      expect(await refused(viewer, name, {})).toMatchObject({ status: 403, code: "forbidden" });
  });
  it("lets a tool that may only read change nothing", async () => {
    expect(await refused(reader, "create_idea", { text: "No" })).toMatchObject({
      code: "insufficient_scope",
      scope: "write",
    });
    expect(await fx.auth.db.select().from(ideas)).toHaveLength(0);
  });
});
