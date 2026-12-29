import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, docs, docVersions, posts } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../../testing/auth-fixture";
import { writeDocText } from "../as-text";
import { deleteDoc, getDoc, keepForMe, listDocs, lockDoc, restoreDoc } from "../docs";
import { addAtEnd } from "../steps";
import { keepQuietVersions, listVersions, readVersion, restoreVersion } from "../versions";
import { calendarHides, showInMyCalendar } from "../../calendar/extras";
import { changeTable } from "./change";
import type { Column } from "./columns";
import { rowDays } from "./days";
import { linkRows } from "./links";
import {
  addRows,
  boardRows,
  calendarRows,
  changeRow,
  inView,
  listRows,
  tableStamp,
  valuesThen,
  type NewRowInput,
} from "./rows";
import { createTable, newView } from "./tables";
import type { Filter, Sort, View } from "./views";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;

const member = (id: string, name: string, more: string[] = []): GuardSession => ({
  member: { id, email: `${name.toLowerCase()}@example.com`, name, appScope: null },
  role: { id: "r", key: null, name: "Writer", permissions: ["marketing.docs", ...more] },
});
const TODAY = "2027-01-15";
const TABLE: Column[] = [
  {
    id: "stage001",
    kind: "choice",
    name: "Stage",
    choices: [
      { id: "planned1", name: "Planned", tone: "neutral" },
      { id: "done0001", name: "Done", tone: "ok" },
    ],
  },
  { id: "cost0001", kind: "number", name: "Cost" },
  { id: "day00001", kind: "date", name: "Day" },
  { id: "who00001", kind: "person", name: "Who" },
  { id: "paid0001", kind: "tick", name: "Paid" },
  {
    id: "tags0001",
    kind: "choices",
    name: "Tags",
    choices: [
      { id: "big00001", name: "Big", tone: "neutral" },
      { id: "far00001", name: "Far", tone: "neutral" },
    ],
  },
  { id: "note0001", kind: "text", name: "Notes" },
  { id: "post0001", kind: "post", name: "Post" },
];

async function table(views: Partial<View>[] = [{}], columns = TABLE, session = ada): Promise<string> {
  const made = await createTable(fx.db, session, {
    title: "Events",
    columns,
    views: views.map((v, i) => ({ ...newView("table", `View ${i}`), id: `view000${i}`, ...v })),
  });
  if (!made.ok) throw new Error(made.message);
  return made.id;
}
async function add(id: string, rows: NewRowInput[], session = ada, view?: string): Promise<string[]> {
  const made = await addRows(fx.db, session, id, rows, { today: TODAY, view });
  if (!made.ok) throw new Error(made.message);
  return made.ids;
}
const titles = async (id: string, filters?: Filter[], sort?: Sort | null, session = ada) =>
  (await listRows(fx.db, session, id, { today: TODAY, filters, sort }))!.rows.map((r) => r.title);

beforeAll(async () => {
  fx = await createAuthFixture();
  ada = member(fx.ownerId, "Ada", ["marketing.manage"]);
  ben = member(await fx.addMember("ben@example.com"), "Ben");
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(docs);
});

describe("rows of a table", () => {
  it("keep the order they were added in, and are not in the tree of docs", async () => {
    const id = await table();
    await add(id, [{ title: "Fair" }, { title: "Meetup", values: { cost0001: "1,200" } }]);
    await add(id, [{ title: "Dinner", values: { stage001: "done", day00001: "24.12.2026" } }], ben);
    const page = (await listRows(fx.db, ben, id, { today: TODAY }))!;
    expect(page.total).toBe(3);
    expect(page.rows.map((r) => [r.title, r.values])).toEqual([
      ["Fair", {}],
      ["Meetup", { cost0001: 1200 }],
      ["Dinner", { stage001: "done0001", day00001: "2026-12-24" }],
    ]);
    expect(page.rows[0]!.hasText).toBe(false);
    expect((await listDocs(fx.db, ada)).map((d) => [d.title, d.table])).toEqual([["Events", true]]);
  });

  it("say which cell is wrong, and nothing is saved then", async () => {
    const id = await table();
    expect(
      await addRows(fx.db, ada, id, [{ title: "Fair", values: { cost0001: "many" } }], { today: TODAY }),
    ).toMatchObject({ ok: false, status: 422, message: "Cost: This needs a number, such as 12 or 12.5." });
    const [row] = await add(id, [{ title: "Fair" }]);
    expect(await changeRow(fx.db, ada, row!, { values: { cost0001: "many" } })).toMatchObject({
      status: 422,
    });
    expect(await changeRow(fx.db, ada, row!, { values: { gone0001: "x" } })).toMatchObject({
      code: "column_gone",
    });
    const stranger = "99999999-9999-4999-8999-999999999999";
    expect(await changeRow(fx.db, ada, row!, { values: { who00001: stranger } })).toMatchObject({
      status: 422,
      message: "Who: This needs somebody of the team.",
    });
    expect((await listRows(fx.db, ada, id, { today: TODAY }))!.rows[0]!.values).toEqual({});
  });

  it("take values of two members at the same time", async () => {
    const id = await table();
    const [row] = await add(id, [{ title: "Fair" }]);
    const both = await Promise.all([
      changeRow(fx.db, ada, row!, { values: { cost0001: 5 } }),
      changeRow(fx.db, ben, row!, { values: { note0001: "Ask the venue" } }),
      changeRow(fx.db, ben, row!, { title: "Spring fair" }),
    ]);
    expect(both.every((b) => b.ok)).toBe(true);
    const [now] = (await listRows(fx.db, ada, id, { today: TODAY }))!.rows;
    expect(now).toMatchObject({ title: "Spring fair", values: { cost0001: 5, note0001: "Ask the venue" } });
  });

  it("keep what somebody else had written in a version", async () => {
    const id = await table();
    const [row] = await add(id, [{ title: "Fair", values: { cost0001: 5 } }]);
    expect(await keepQuietVersions(fx.db, new Date(Date.now() + 3_600_000))).toBe(0);
    await changeRow(fx.db, ben, row!, { values: { cost0001: 7 } });
    const [version] = (await listVersions(fx.db, ada, row!))!;
    expect(version).toMatchObject({ title: "Fair" });
    const read = (await readVersion(fx.db, ada, row!, version!.id))!;
    expect(read.values).toEqual({ cost0001: 5 });
    expect(await valuesThen(fx.db, ada, read)).toMatchObject({ values: { cost0001: 5 } });
    expect(await restoreVersion(fx.db, ada, row!, version!.id)).toMatchObject({ ok: true });
    const [now] = (await listRows(fx.db, ada, id, { today: TODAY }))!.rows;
    expect(now!.values).toEqual({ cost0001: 5 });
    // What Ben had written is a version now, too.
    expect(await fx.db.$count(docVersions, eq(docVersions.docId, row!))).toBe(2);
  });

  it("cannot be changed while the table is locked", async () => {
    const id = await table();
    const [row] = await add(id, [{ title: "Fair" }]);
    await lockDoc(fx.db, ada, id, true);
    expect(await changeRow(fx.db, ben, row!, { title: "X" })).toMatchObject({ code: "locked" });
    expect(await addRows(fx.db, ben, id, [{}], { today: TODAY })).toMatchObject({ code: "locked" });
  });

  it("belong to one member when the table does", async () => {
    const id = await table();
    const [row] = await add(id, [{ title: "Fair" }]);
    expect(await keepForMe(fx.db, ada, id, true)).toMatchObject({ ok: true });
    await add(id, [{ title: "Meetup" }]);
    expect(await listRows(fx.db, ben, id, { today: TODAY })).toBeNull();
    expect(await changeRow(fx.db, ben, row!, { title: "X" })).toMatchObject({ status: 404 });
    expect(await titles(id)).toEqual(["Fair", "Meetup"]);
    expect(await fx.db.$count(docs, eq(docs.privateTo, fx.ownerId))).toBe(3);
  });

  it("show a post only to those who may see it", async () => {
    const id = await table();
    const reader = member(fx.ownerId, "Ada", ["blog.view"]);
    await fx.db.insert(apps).values({ slug: "site", name: "Site" }).onConflictDoNothing();
    const [post] = await fx.db
      .insert(posts)
      .values({ appSlug: "site", slug: "news", title: "News", date: "2027-01-10", status: "scheduled" })
      .returning({ id: posts.id });
    const [row] = await add(id, [{ title: "Fair", values: { post0001: `blog:${post!.id}` } }], reader);
    const seen = (await listRows(fx.db, reader, id, { today: TODAY }))!;
    expect(seen.names.blog[post!.id]).toMatchObject({ state: "ok", title: "News", status: "scheduled" });
    const others = (await listRows(fx.db, ben, id, { today: TODAY }))!;
    expect(others.names.blog[post!.id]).toEqual({ state: "not_allowed" });
    // Nobody can find out about a post by writing its number into a cell.
    expect(await changeRow(fx.db, ben, row!, { values: { post0001: `blog:${post!.id}` } })).toMatchObject({
      status: 422,
    });
  });
});

describe("filter, order and sum", () => {
  let id: string;
  beforeEach(async () => {
    id = await table();
    await add(id, [
      {
        title: "Fair",
        values: { stage001: "planned1", cost0001: 1200, day00001: "2027-01-10", who00001: ada.member.id },
      },
      {
        title: "Meetup",
        values: { stage001: "done0001", cost0001: 50.5, day00001: "2027-01-15", paid0001: true },
      },
      { title: "Dinner 100%", values: { cost0001: -3, tags0001: ["far00001", "big00001"], note0001: "a_b" } },
      { title: "", values: { who00001: ben.member.id, day00001: "2027-02-01", tags0001: ["big00001"] } },
    ]);
  });
  const filter = (column: string, how: Filter["how"], value?: Filter["value"]): Filter[] => [
    { column, how, value },
  ];

  it.each<[string, Filter[], string[]]>([
    ["words", filter("name", "contains", "EE"), ["Meetup"]],
    ["a sign with a meaning of its own", filter("name", "contains", "0%"), ["Dinner 100%"]],
    ["the same", filter("note0001", "contains", "a_b"), ["Dinner 100%"]],
    ["nothing like it", filter("note0001", "contains", "axb"), []],
    ["not these words", filter("name", "contains_not", "e"), ["Fair", ""]],
    ["no name", filter("name", "empty"), [""]],
    ["exactly these words", filter("name", "is", "fair"), ["Fair"]],
    ["a choice", filter("stage001", "any_of", ["planned1", "done0001"]), ["Fair", "Meetup"]],
    ["not a choice", filter("stage001", "none_of", ["done0001"]), ["Fair", "Dinner 100%", ""]],
    ["one of several choices", filter("tags0001", "any_of", ["far00001"]), ["Dinner 100%"]],
    ["none of several choices", filter("tags0001", "none_of", ["big00001"]), ["Fair", "Meetup"]],
    ["several choices, none", filter("tags0001", "empty"), ["Fair", "Meetup"]],
    ["more than", filter("cost0001", "over", 50), ["Fair", "Meetup"]],
    ["less than", filter("cost0001", "under", 0), ["Dinner 100%"]],
    ["exactly as much", filter("cost0001", "is", 50.5), ["Meetup"]],
    ["before today", filter("day00001", "before", "today"), ["Fair"]],
    ["today", filter("day00001", "is", "today"), ["Meetup"]],
    ["after a day", filter("day00001", "after", "2027-01-15"), [""]],
    ["no day", filter("day00001", "empty"), ["Dinner 100%"]],
    ["ticked", filter("paid0001", "on"), ["Meetup"]],
    ["not ticked", filter("paid0001", "off"), ["Fair", "Dinner 100%", ""]],
    ["no post", filter("post0001", "filled"), []],
    [
      "two at once",
      [...filter("cost0001", "over", 0), ...filter("stage001", "any_of", ["done0001"])],
      ["Meetup"],
    ],
  ])("%s", async (_, filters, wanted) => expect(await titles(id, filters)).toEqual(wanted));

  it("shows each member their own rows with one filter", async () => {
    const mine = filter("who00001", "any_of", ["me"]);
    expect(await titles(id, mine, null, ada)).toEqual(["Fair"]);
    expect(await titles(id, mine, null, ben)).toEqual([""]);
  });

  it.each<[Sort, string[]]>([
    [{ column: "name", down: false }, ["Dinner 100%", "Fair", "Meetup", ""]],
    [{ column: "name", down: true }, ["Meetup", "Fair", "Dinner 100%", ""]],
    [{ column: "cost0001", down: false }, ["Dinner 100%", "Meetup", "Fair", ""]],
    [{ column: "cost0001", down: true }, ["Fair", "Meetup", "Dinner 100%", ""]],
    [{ column: "stage001", down: true }, ["Meetup", "Fair", "Dinner 100%", ""]],
    [{ column: "tags0001", down: false }, ["Dinner 100%", "", "Fair", "Meetup"]],
    [{ column: "day00001", down: true }, ["", "Meetup", "Fair", "Dinner 100%"]],
    [{ column: "who00001", down: false }, ["", "Fair", "Meetup", "Dinner 100%"]],
    [{ column: "paid0001", down: false }, ["Meetup", "Fair", "Dinner 100%", ""]],
    [{ column: "post0001", down: false }, ["Fair", "Meetup", "Dinner 100%", ""]],
  ])("in order by %j", async (sort, wanted) => expect(await titles(id, [], sort)).toEqual(wanted));

  it("adds up the rows that are shown", async () => {
    const page = await listRows(fx.db, ada, id, {
      today: TODAY,
      filters: filter("cost0001", "over", 0),
      limit: 1,
    });
    expect(page).toMatchObject({ total: 2, sums: { cost0001: 1250.5 } });
    expect(page!.rows).toHaveLength(1);
  });

  it("does not fail on a value of another kind that is still there", async () => {
    await fx.db
      .execute(sql`update docs set values = '{"cost0001": "many", "tags0001": "x", "paid0001": 3, "day00001": 5}'
      where title = 'Fair'`);
    expect(await titles(id, filter("cost0001", "over", 0), { column: "cost0001", down: true })).toEqual([
      "Meetup",
    ]);
    expect(await titles(id, filter("tags0001", "none_of", ["big00001"]))).toEqual(["Fair", "Meetup"]);
    expect(await titles(id, filter("paid0001", "on"), { column: "tags0001", down: false })).toEqual([
      "Meetup",
    ]);
    expect((await listRows(fx.db, ada, id, { today: TODAY }))!.rows[0]!.values).toEqual({});
  });
});

describe("views", () => {
  it("give a new row what their filters ask for", async () => {
    const id = await table([
      { filters: [{ column: "stage001", how: "any_of", value: ["done0001"] }] },
      { filters: [{ column: "cost0001", how: "over", value: 5 }] },
    ]);
    const [row] = await add(id, [{}], ada, "view0000");
    expect(await inView(fx.db, ada, id, [row!], { today: TODAY, view: "view0000" })).toEqual([row]);
    const [other] = await add(id, [{ title: "Meetup" }], ada, "view0001");
    expect(await inView(fx.db, ada, id, [other!], { today: TODAY, view: "view0001" })).toEqual([]);
    expect((await listRows(fx.db, ada, id, { today: TODAY }))!.rows.map((r) => r.id)).toEqual([row]);
  });

  it("make a board, with a place for rows without a value", async () => {
    const id = await table([{ kind: "board", group: "stage001" }, { kind: "board" }]);
    await add(id, [
      ...Array.from({ length: 52 }, (_, i) => ({ title: `P${i}`, values: { stage001: "planned1" } })),
      { title: "Fair", values: { stage001: "done0001" } },
      { title: "Meetup" },
    ]);
    // A choice that was taken away counts as none.
    await fx.db.execute(sql`update docs set values = '{"stage001": "gone0001"}' where title = 'P51'`);
    const board = (await boardRows(fx.db, ada, id, { today: TODAY }))!;
    expect(new Map(board.groups.map((g) => [g.key, g.total]))).toEqual(
      new Map([
        ["planned1", 51],
        ["done0001", 1],
        [null, 2],
      ]),
    );
    expect(board.rows.filter((r) => r.group === "planned1")).toHaveLength(50);
    expect(board.rows.filter((r) => r.group === null).map((r) => r.title)).toEqual(["P51", "Meetup"]);
    const more = (await boardRows(fx.db, ada, id, { today: TODAY, group: "planned1", offset: 50 }))!;
    expect(more.rows.map((r) => r.title)).toEqual(["P50"]);
    expect(await boardRows(fx.db, ada, id, { today: TODAY, view: "view0001" })).toBeNull();
  });

  it("make a calendar, with the rows that have no day beside it", async () => {
    const id = await table([{ kind: "calendar", date: "day00001" }]);
    await add(id, [
      { title: "Dinner", values: { day00001: "2027-01-31" } },
      { title: "Fair", values: { day00001: "2027-01-01" } },
      { title: "Meetup", values: { day00001: "2027-02-01" } },
      { title: "Someday" },
    ]);
    const month = await calendarRows(fx.db, ada, id, { today: TODAY, from: "2027-01-01", to: "2027-02-01" });
    expect(month!.rows.map((r) => r.title)).toEqual(["Fair", "Dinner"]);
    expect(month!.undated.map((r) => r.title)).toEqual(["Someday"]);
    expect(month).toMatchObject({ more: 0, undatedTotal: 1 });
  });
});

describe("rows of another table", () => {
  it("are linked from both ends, and a deleted one is gone from the other", async () => {
    const rowsColumn = (other: string, side: "a" | "b"): Column => ({
      id: `rows000${side}`,
      kind: "rows",
      name: "Partner",
      table: other,
      link: "link0001",
      side,
    });
    const partners = await table([{}], []);
    const events = await table([{}], [rowsColumn(partners, "a")]);
    await fx.db.execute(
      sql`update doc_tables set columns = ${JSON.stringify([rowsColumn(events, "b")])}::jsonb where doc_id = ${partners}`,
    );
    const [fair, meetup] = await add(events, [{ title: "Fair" }, { title: "Meetup" }]);
    const [north] = await add(partners, [{ title: "North" }]);
    const both = await Promise.all([
      linkRows(fx.db, ada, fair!, { column: "rows000a", add: [north!] }),
      linkRows(fx.db, ben, north!, { column: "rows000b", add: [fair!, meetup!] }),
    ]);
    expect(both).toEqual([{ ok: true }, { ok: true }]);
    const linked = async (tableId: string) =>
      (await listRows(fx.db, ben, tableId, { today: TODAY }))!.rows.map((r) =>
        Object.values(r.links).flatMap((l) => l.rows.map((o) => o.title)),
      );
    expect(await linked(events)).toEqual([["North"], ["North"]]);
    expect((await linked(partners))[0]!.sort()).toEqual(["Fair", "Meetup"]);
    const filled: Filter[] = [{ column: "rows000a", how: "filled" }];
    expect(await titles(events, filled)).toEqual(["Fair", "Meetup"]);
    await deleteDoc(fx.db, ada, north!);
    expect(await linked(events)).toEqual([[], []]);
    expect(await titles(events, filled)).toEqual([]);
    expect(await linkRows(fx.db, ada, fair!, { column: "rows000a", add: [meetup!] })).toMatchObject({
      status: 422,
    });
  });
});

describe("rows in the Calendar", () => {
  const JANUARY = { from: "2027-01-01", to: "2027-01-31" };
  const days = async (session = ada) => (await rowDays(fx.db, session, JANUARY)).rows.map((r) => r.title);
  const show = (id: string, column: string | null) =>
    changeTable(fx.db, ada, id, { do: "show_in_calendar", column });

  it("stand on their day with the name of the table, once somebody turned it on", async () => {
    const id = await table();
    const [fair] = await add(id, [
      { title: "Fair", values: { day00001: "2027-01-14" } },
      { title: "Before", values: { day00001: "2026-12-31" } },
      { title: "Last", values: { day00001: "2027-01-31" } },
      { title: "After", values: { day00001: "2027-02-01" } },
      { title: "Some time" },
    ]);
    expect(await rowDays(fx.db, ada, JANUARY)).toEqual({ rows: [], more: 0, tables: 0 });
    expect(await show(id, "cost0001")).toMatchObject({ code: "no_date" });
    expect(await show(id, "day00001")).toMatchObject({ ok: true });
    const there = await rowDays(fx.db, ben, JANUARY);
    expect(there).toMatchObject({ more: 0, tables: 1 });
    expect(there.rows).toEqual([
      {
        id: fair,
        title: "Fair",
        day: "2027-01-14",
        table: { id, title: "Events" },
        column: "day00001",
        locked: false,
      },
      expect.objectContaining({ title: "Last" }),
    ]);
    expect(await show(id, null)).toMatchObject({ ok: true });
    expect(await days()).toEqual([]);
  });

  it("are only those the member may open", async () => {
    const id = await table();
    await add(id, [{ title: "Fair", values: { day00001: "2027-01-14" } }]);
    await show(id, "day00001");
    const reader = { ...ben, role: { ...ben.role, permissions: ["blog.view"] } } as GuardSession;
    expect(await rowDays(fx.db, reader, JANUARY)).toEqual({ rows: [], more: 0, tables: 0 });
    await keepForMe(fx.db, ada, id, true);
    expect(await days()).toEqual(["Fair"]);
    expect(await days(ben)).toEqual([]);
    expect(await days({ ...ada, tool: true } as unknown as GuardSession)).toEqual([]);
    await deleteDoc(fx.db, ada, id);
    expect(await days()).toEqual([]);
  });

  it("cannot be moved there while the row or its table is locked", async () => {
    const id = await table();
    await add(id, [{ title: "Fair", values: { day00001: "2027-01-14" } }]);
    await show(id, "day00001");
    await lockDoc(fx.db, ada, id, true);
    expect((await rowDays(fx.db, ada, JANUARY)).rows).toMatchObject([{ locked: true }]);
  });

  it("can be switched off by each member for themselves", async () => {
    // Tasks are off until a member ticks them, and stay as they are here.
    expect(await calendarHides(fx.db, ben)).toEqual(["tasks"]);
    await showInMyCalendar(fx.db, ben, "rows", false);
    await showInMyCalendar(fx.db, ben, "rows", false);
    expect(await calendarHides(fx.db, ben)).toEqual(["tasks", "rows"]);
    expect(await calendarHides(fx.db, ada)).toEqual(["tasks"]);
    await showInMyCalendar(fx.db, ben, "rows", true);
    expect(await calendarHides(fx.db, ben)).toEqual(["tasks"]);
  });
});

it("a locked table locks each of its rows, by every way to one", async () => {
  const id = await table();
  const [fair, gone] = await add(id, [
    { title: "Fair", values: { cost0001: 5 } },
    { title: "Gone", values: {} },
  ]);
  await changeRow(fx.db, ben, fair!, { values: { cost0001: 7 } });
  const [version] = (await listVersions(fx.db, ben, fair!))!;
  await deleteDoc(fx.db, ben, gone!);
  const { version: read } = (await getDoc(fx.db, ben, fair!))!;
  await lockDoc(fx.db, ada, id, true);

  const locked = { ok: false, status: 409, code: "locked" };
  expect((await getDoc(fx.db, ben, fair!))!.lockedBy).toBe("owner@example.com");
  expect(await writeDocText(fx.db, ben, fair!, { version: read, title: "Other" })).toMatchObject(locked);
  expect(await writeDocText(fx.db, ben, fair!, { version: read, text: "Other" })).toMatchObject(locked);
  const line = { type: "paragraph" as const, content: [{ type: "text" as const, text: "More" }] };
  expect(await addAtEnd(fx.db, ben, fair!, [line])).toMatchObject(locked);
  expect(await restoreVersion(fx.db, ben, fair!, version!.id)).toMatchObject(locked);
  expect(await deleteDoc(fx.db, ben, fair!)).toMatchObject(locked);
  expect(await restoreDoc(fx.db, ben, gone!)).toMatchObject(locked);
  // A row alone cannot be unlocked while its table is not.
  expect(await lockDoc(fx.db, ada, fair!, false)).toMatchObject(locked);

  await lockDoc(fx.db, ada, id, false);
  expect((await getDoc(fx.db, ben, fair!))!.lockedBy).toBeNull();
  const [row] = (await listRows(fx.db, ben, id, { today: TODAY }))!.rows;
  expect(row).toMatchObject({ title: "Fair", values: { cost0001: 7 } });
  expect(await restoreDoc(fx.db, ben, gone!)).toMatchObject({ ok: true });
});

it("a full table answers in time, and takes no more", async () => {
  const id = await table([
    {
      kind: "board",
      group: "stage001",
      filters: [{ column: "note0001", how: "contains", value: "note" }],
      sort: { column: "cost0001", down: true },
    },
  ]);
  await add(
    id,
    Array.from({ length: 5_000 }, (_, i) => ({
      title: `Row ${i}`,
      values: {
        cost0001: (i * 7919) % 5003,
        stage001: i % 3 === 0 ? "planned1" : "done0001",
        note0001: `A note for row ${i}`,
        day00001: "2027-01-10",
        tags0001: ["big00001"],
        who00001: ada.member.id,
      },
    })),
  );
  expect(await addRows(fx.db, ada, id, [{}], { today: TODAY })).toMatchObject({ code: "table_full" });
  const took: Record<string, number> = {};
  const time = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    await run();
    const start = performance.now();
    const answer = await run();
    took[what] = Math.round(performance.now() - start);
    return answer;
  };
  const page = await time("page", () => listRows(fx.db, ada, id, { today: TODAY, offset: 4_900 }));
  expect(page!.rows).toHaveLength(100);
  await time("board", () => boardRows(fx.db, ada, id, { today: TODAY }));
  await time("order", () =>
    listRows(fx.db, ada, id, { today: TODAY, sort: { column: "tags0001", down: false } }),
  );
  await time("stamp", () => tableStamp(fx.db, ada, id));
  console.info("5,000 rows, milliseconds:", took);
  for (const ms of Object.values(took)) expect(ms).toBeLessThan(300);
}, 60_000);
