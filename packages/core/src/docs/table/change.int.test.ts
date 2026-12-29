import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { docRowLinks, docs } from "../../db/schema";
import type { GuardSession } from "../../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../../testing/auth-fixture";
import { cleanUpDocs } from "../cleanup";
import {
  createDoc,
  getDoc,
  keepForMe,
  listDeletedDocs,
  listDocs,
  lockDoc,
  moveDoc,
  restoreDoc,
} from "../docs";
import type { DocJson } from "../schema";
import { addSteps } from "../steps";
import { changeTable, type TableChange, type TableChanged } from "./change";
import { linkRows } from "./links";
import { addRows, listRows, type NewRowInput } from "./rows";
import { createTable, getTable } from "./tables";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;
const TODAY = "2027-01-15";

const member = (id: string, name: string, more: string[] = []): GuardSession => ({
  member: { id, email: `${name.toLowerCase()}@example.com`, name, appScope: null },
  role: { id: "r", key: null, name: "Writer", permissions: ["marketing.docs", ...more] },
});
async function table(title = "Events", more: object = {}): Promise<string> {
  const made = await createTable(fx.db, ada, { title, ...more });
  if (!made.ok) throw new Error(made.message);
  return made.id;
}
async function change(id: string, input: TableChange, options = {}, session = ada): Promise<TableChanged> {
  const done = await changeTable(fx.db, session, id, input, options);
  if (!done.ok) throw new Error(done.message);
  return done;
}
async function add(id: string, rows: NewRowInput[]): Promise<string[]> {
  const made = await addRows(fx.db, ada, id, rows, { today: TODAY });
  if (!made.ok) throw new Error(made.message);
  return made.ids;
}
const cells = async (id: string, column: string) =>
  (await listRows(fx.db, ada, id, { today: TODAY }))!.rows.map((r) => r.values[column] ?? null);

beforeAll(async () => {
  fx = await createAuthFixture();
  ada = member(fx.ownerId, "Ada", ["marketing.manage"]);
  ben = member(await fx.addMember("ben@example.com"), "Ben");
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(docs);
});

describe("columns", () => {
  it("are added by two members at once", async () => {
    const id = await table();
    await Promise.all([
      change(id, { do: "add_column", kind: "number", name: "Cost" }),
      change(id, { do: "add_column", kind: "date" }, {}, ben),
      change(id, { do: "add_column", kind: "date" }, {}, ben),
    ]);
    const now = (await getTable(fx.db, ben, id))!;
    expect(now.columns.map((c) => c.name).sort()).toEqual(["Cost", "Date", "Date 2"]);
    expect(now.revision).toBe(4);
    expect(await changeTable(fx.db, ada, id, { do: "add_column", kind: "text", name: "cost" })).toMatchObject(
      {
        code: "same_name",
      },
    );
    expect(await changeTable(fx.db, ada, id, { do: "add_column", kind: "text", name: "Name" })).toMatchObject(
      {
        code: "same_name",
      },
    );
  });

  it("show another name of a choice in every row", async () => {
    const id = await table();
    const { made } = await change(id, {
      do: "add_column",
      kind: "choice",
      name: "Stage",
      choices: [{ name: "Planned" }, { name: "Done", tone: "ok" }],
    });
    await add(id, [{ values: { [made!]: "Planned" } }, { values: { [made!]: "Done" } }]);
    const [planned, done] = (await getTable(fx.db, ada, id))!.columns[0]!.choices!;
    await change(id, {
      do: "change_column",
      column: made!,
      choices: [{ id: planned!.id, name: "Confirmed" }, done!],
    });
    expect(await cells(id, made!)).toEqual([planned!.id, done!.id]);
    expect((await getTable(fx.db, ada, id))!.columns[0]!.choices!.map((c) => c.name)).toEqual([
      "Confirmed",
      "Done",
    ]);
    // Taking one away says who loses it, before and after.
    const without: TableChange = { do: "change_column", column: made!, choices: [done!] };
    expect(await change(id, without, { trial: true })).toMatchObject({ held: 2, lost: 1 });
    expect((await getTable(fx.db, ada, id))!.columns[0]!.choices).toHaveLength(2);
    await change(id, without);
    expect(await cells(id, made!)).toEqual([null, done!.id]);
  });

  it("change their kind, with a warning before and a way back", async () => {
    const id = await table();
    const { made: cost } = await change(id, { do: "add_column", kind: "text", name: "Cost" });
    const [view] = (await getTable(fx.db, ada, id))!.views;
    await change(id, {
      do: "change_view",
      view: view!.id,
      sort: { column: cost!, down: true },
      filters: [{ column: cost!, how: "filled" }],
      hidden: [cost!],
    });
    await add(id, [
      { values: { [cost!]: "1,200" } },
      { values: { [cost!]: "a lot" } },
      { values: { [cost!]: "7" } },
    ]);
    const turn: TableChange = { do: "turn_column", column: cost!, kind: "number" };
    expect(await change(id, turn, { trial: true })).toMatchObject({ held: 3, lost: 1, views: ["Table"] });
    const { made: amount, undo } = await change(id, turn);
    const now = (await getTable(fx.db, ada, id))!;
    expect(now.columns).toEqual([{ id: amount, kind: "number", name: "Cost" }]);
    expect(now.views[0]).toMatchObject({
      hidden: [amount],
      filters: [],
      sort: { column: amount, down: true },
    });
    expect(await cells(id, amount!)).toEqual([1200, 7, null]);
    await change(id, { do: "undo_column", column: undo! });
    const back = (await getTable(fx.db, ada, id))!;
    expect(back.columns).toEqual([{ id: cost, kind: "text", name: "Cost" }]);
    expect(back.views[0]).toMatchObject({
      hidden: [cost],
      filters: [{ column: cost, how: "filled" }],
      sort: { column: cost, down: true },
    });
    expect((await cells(id, cost!)).sort()).toEqual(["1,200", "7", "a lot"]);
  });

  it("become choices from what stands in them", async () => {
    const id = await table();
    const { made: city } = await change(id, { do: "add_column", kind: "text", name: "City" });
    await add(
      id,
      ["Rome", "Berlin", "rome"].map((v) => ({ values: { [city!]: v } })),
    );
    const { made } = await change(id, { do: "turn_column", column: city!, kind: "choice" });
    const [rome, berlin] = (await getTable(fx.db, ada, id))!.columns[0]!.choices!;
    expect([rome!.name, berlin!.name]).toEqual(["Rome", "Berlin"]);
    expect(await cells(id, made!)).toEqual([rome!.id, berlin!.id, rome!.id]);
    expect(
      await changeTable(fx.db, ada, id, { do: "turn_column", column: made!, kind: "rows" }),
    ).toMatchObject({
      code: "cannot_turn",
    });
  });

  it("are deleted from the views that use them, and those are named", async () => {
    const id = await table();
    const { made: board } = await change(id, { do: "add_view", kind: "board", make: "choice" });
    const { group } = (await getTable(fx.db, ada, id))!.views.find((v) => v.id === board)!;
    const [row] = await add(id, [{ title: "Fair", values: { [group!]: "Done" } }]);
    const done = await change(id, { do: "delete_column", column: group! });
    expect(done).toMatchObject({ views: ["Board"], held: 1, lost: 1 });
    expect(done.table.views.find((v) => v.id === board)).toMatchObject({ group: null });
    expect(done.table.columns).toEqual([]);
    await change(id, { do: "undo_column", column: done.undo! });
    const back = (await getTable(fx.db, ada, id))!;
    expect(back.views.find((v) => v.id === board)).toMatchObject({ group });
    expect(await cells(id, group!)).toEqual([back.columns[0]!.choices![2]!.id]);
    // After a day the values are gone for good.
    await change(id, { do: "delete_column", column: group! });
    await cleanUpDocs(fx.db, new Date(Date.now() + 25 * 3_600_000));
    const [stored] = await fx.db.select({ values: docs.values }).from(docs).where(eq(docs.id, row!));
    expect(stored!.values).toEqual({});
    expect(await changeTable(fx.db, ada, id, { do: "undo_column", column: group! })).toMatchObject({
      code: "undo_gone",
    });
  });

  it("move, and stay as they are while the table is locked", async () => {
    const id = await table();
    const { made: a } = await change(id, { do: "add_column", kind: "text", name: "A" });
    const { made: b } = await change(id, { do: "add_column", kind: "text", name: "B" });
    const moved = await change(id, { do: "move_column", column: b!, before: a! });
    expect(moved.table.columns.map((c) => c.name)).toEqual(["B", "A"]);
    await lockDoc(fx.db, ada, id, true);
    expect(await changeTable(fx.db, ben, id, { do: "delete_column", column: a! })).toMatchObject({
      code: "locked",
    });
  });
});

describe("a column with rows of another table", () => {
  it("stands in both tables, goes from both, and comes back in both", async () => {
    const events = await table("Events");
    const partners = await table("Partners");
    const { made } = await change(events, { do: "add_column", kind: "rows", table: partners });
    const names = async (id: string) => (await getTable(fx.db, ada, id))!.columns.map((c) => c.name);
    expect([await names(events), await names(partners)]).toEqual([["Partners"], ["Events"]]);
    const [fair] = await add(events, [{ title: "Fair" }]);
    const [north] = await add(partners, [{ title: "North" }]);
    await linkRows(fx.db, ada, fair!, { column: made!, add: [north!] });
    const { undo, held } = await change(events, { do: "delete_column", column: made! });
    expect(held).toBe(1);
    expect([await names(events), await names(partners)]).toEqual([[], []]);
    await change(events, { do: "undo_column", column: undo! });
    const [row] = (await listRows(fx.db, ada, partners, { today: TODAY }))!.rows;
    expect(Object.values(row!.links)).toEqual([{ rows: [{ id: fair, title: "Fair" }], total: 1 }]);
    await change(events, { do: "delete_column", column: made! });
    await cleanUpDocs(fx.db, new Date(Date.now() + 25 * 3_600_000));
    expect(await fx.db.$count(docRowLinks)).toBe(0);
  });

  it("does not join what the team sees with what one member keeps", async () => {
    const events = await table("Events");
    const mine = await table("Mine", { privateToMe: true });
    expect(
      await changeTable(fx.db, ada, mine, { do: "add_column", kind: "rows", table: events }),
    ).toMatchObject({
      code: "not_the_same_readers",
    });
    expect(
      await changeTable(fx.db, ben, events, { do: "add_column", kind: "rows", table: mine }),
    ).toMatchObject({
      status: 404,
    });
    expect(
      await changeTable(fx.db, ada, events, { do: "add_column", kind: "rows", table: events }),
    ).toMatchObject({ code: "same_table" });
  });

  it("keeps both tables with the same readers", async () => {
    const events = await table("Events");
    const partners = await table("Partners");
    const { made } = await change(events, { do: "add_column", kind: "rows", table: partners });
    const mine = await createDoc(fx.db, ada, { title: "Mine", privateToMe: true });
    if (!mine.ok) throw new Error(mine.message);
    const refused = { status: 409, code: "linked_table", message: expect.stringMatching(/Events.*Partners/) };
    expect(await keepForMe(fx.db, ada, events, true)).toMatchObject(refused);
    expect(await moveDoc(fx.db, ada, events, { parentId: mine.id })).toMatchObject(refused);
    expect((await getTable(fx.db, ben, events))!.columns).toHaveLength(1);

    // Without the column nothing holds them together, and it does not come back over the border.
    await change(events, { do: "delete_column", column: made! });
    expect(await keepForMe(fx.db, ada, events, true)).toEqual({ ok: true });
    expect(await changeTable(fx.db, ada, events, { do: "undo_column", column: made! })).toMatchObject({
      code: "undo_gone",
    });
    expect((await getTable(fx.db, ben, partners))!.columns).toEqual([]);
  });

  it("goes with both tables when they stand in one doc", async () => {
    const plan = await createDoc(fx.db, ada, { title: "Plan" });
    if (!plan.ok) throw new Error(plan.message);
    const events = await table("Events", { parentId: plan.id });
    const partners = await table("Partners", { parentId: plan.id });
    await change(events, { do: "add_column", kind: "rows", table: partners });
    expect(await keepForMe(fx.db, ada, plan.id, true)).toEqual({ ok: true });
    expect(await getTable(fx.db, ben, partners)).toBeNull();
    expect(await keepForMe(fx.db, ada, plan.id, false)).toEqual({ ok: true });
    expect((await getTable(fx.db, ben, partners))!.columns).toHaveLength(1);
  });

  it("does not come back into a table that was locked since", async () => {
    const events = await table("Events");
    const partners = await table("Partners");
    const { made } = await change(events, { do: "add_column", kind: "rows", table: partners });
    await change(events, { do: "delete_column", column: made! });
    await lockDoc(fx.db, ada, partners, true);
    expect(await changeTable(fx.db, ben, events, { do: "undo_column", column: made! })).toMatchObject({
      code: "locked",
    });
  });
});

describe("views", () => {
  it("say which column is missing", async () => {
    const id = await table();
    expect(await changeTable(fx.db, ada, id, { do: "add_view", kind: "board" })).toMatchObject({
      code: "column_needed",
      message: "A board needs a column with one choice or a person.",
    });
    expect(await changeTable(fx.db, ada, id, { do: "add_view", kind: "calendar" })).toMatchObject({
      code: "column_needed",
    });
    const { made, table: now } = await change(id, { do: "add_view", kind: "calendar", make: "date" });
    expect(now.views.find((v) => v.id === made)).toMatchObject({
      name: "Calendar",
      date: now.columns[0]!.id,
    });
    await change(id, { do: "show_in_calendar", column: now.columns[0]!.id });
    expect((await getTable(fx.db, ada, id))!.calendarColumn).toBe(now.columns[0]!.id);
  });

  it("refuse a filter that does not fit, and the last one stays", async () => {
    const id = await table();
    const [view] = (await getTable(fx.db, ada, id))!.views;
    expect(
      await changeTable(fx.db, ada, id, {
        do: "change_view",
        view: view!.id,
        filters: [{ column: "gone0001", how: "is", value: "x" }],
      }),
    ).toMatchObject({ status: 422 });
    expect(await changeTable(fx.db, ada, id, { do: "delete_view", view: view!.id })).toMatchObject({
      code: "last_view",
    });
    const { made } = await change(id, { do: "add_view", kind: "list" });
    const moved = await change(id, { do: "move_view", view: made!, before: view!.id });
    expect(moved.table.views.map((v) => v.name)).toEqual(["List", "Table"]);
    await change(id, { do: "delete_view", view: view!.id });
    expect((await getTable(fx.db, ada, id))!.views.map((v) => v.name)).toEqual(["List"]);
  });
});

describe("a table in a text", () => {
  const withBlock = (table: string): DocJson => ({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Plan" }] },
      { type: "tableView", attrs: { id: "block001", table } },
    ],
  });
  async function doc(title: string, body?: DocJson, more: object = {}): Promise<string> {
    const made = await createDoc(fx.db, ada, { title, body, ...more });
    if (!made.ok) throw new Error(made.message);
    return made.id;
  }
  const insert = (table: string, at: number) => ({
    stepType: "replace",
    from: at,
    to: at,
    slice: { content: [{ type: "tableView", attrs: { table, view: null, id: "block002" } }] },
  });
  const steps = async (id: string, ...list: object[]) => {
    const { version } = (await getDoc(fx.db, ada, id))!;
    expect(await addSteps(fx.db, ada, id, { version, steps: list, client: "pageone01" })).toMatchObject({
      ok: true,
    });
  };
  /** Behind the line "Plan", which is six places long. */
  const drop = { stepType: "replace", from: 6, to: 7 };
  const tree = async () => (await listDocs(fx.db, ada)).map((d) => d.title);

  it("goes with its last block, and comes back with it", async () => {
    const plan = await doc("Plan");
    const events = await table("Events", { inText: true, parentId: plan });
    await add(events, [{ title: "Fair" }]);
    await steps(plan, insert(events, 2));
    const notes = await doc("Notes", withBlock(events));
    await steps(plan, { stepType: "replace", from: 2, to: 3 });
    // The other text still shows it, so it moves there.
    expect((await getDoc(fx.db, ada, events))?.parentId).toBe(notes);
    await steps(notes, drop);
    expect(await tree()).toEqual(["Plan", "Notes"]);
    expect(await listDeletedDocs(fx.db, ada)).toMatchObject([{ title: "Events", inside: 1 }]);
    await steps(notes, insert(events, 6));
    expect((await tree()).sort()).toEqual(["Events", "Notes", "Plan"]);
    expect((await listRows(fx.db, ada, events, { today: TODAY }))!.total).toBe(1);
  });

  it("stays when it has a place of its own", async () => {
    const events = await table("Events");
    const plan = await doc("Plan", withBlock(events));
    await steps(plan, drop);
    expect((await tree()).sort()).toEqual(["Events", "Plan"]);
  });

  it("moves out of a doc that is deleted while another one shows it", async () => {
    const plan = await doc("Plan");
    const events = await table("Events", { inText: true, parentId: plan });
    await steps(plan, insert(events, 2));
    const notes = await doc("Notes", withBlock(events));
    const { deleteDoc } = await import("../docs");
    expect(await deleteDoc(fx.db, ada, plan)).toMatchObject({ ok: true, inside: 0 });
    expect((await getDoc(fx.db, ada, events))?.parentId).toBe(notes);
    await restoreDoc(fx.db, ada, plan);
    expect((await tree()).sort()).toEqual(["Events", "Notes", "Plan"]);
  });

  it("goes along when its doc is kept for one member", async () => {
    const plan = await doc("Plan");
    const events = await table("Events", { inText: true, parentId: plan });
    await add(events, [{ title: "Fair" }]);
    expect(await keepForMe(fx.db, ada, plan, true)).toMatchObject({ ok: true });
    expect(await getTable(fx.db, ben, events)).toBeNull();
    expect((await getTable(fx.db, ada, events))?.privateToMe).toBe(true);
  });
});
