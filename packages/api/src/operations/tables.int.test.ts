import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { docs, rateLimitCounters } from "@studio/core/db/schema";
import { queryInput } from "../rest";
import { EVERYTHING } from "../catalogue";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let full: string;
let reading: string;
let posting: string;
let assistant: Awaited<ReturnType<StudioFixture["assistant"]>>;

beforeAll(async () => {
  fx = await createStudioFixture();
  full = (await fx.token({ scopes: ["read", "write", "docs"] })).token;
  reading = (await fx.token({ scopes: ["read", "docs"] })).token;
  posting = (await fx.token({ scopes: ["read", "write", "publish"] })).token;
  assistant = await fx.assistant("owner");
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.auth.db.delete(docs);
  await fx.auth.db.delete(rateLimitCounters);
});

const refused = async (token: string, name: string, input: unknown) => {
  const result = await fx.call(token, name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  const { code, message, problems } = result.error;
  return { status: result.status, code, message, problems };
};
const COLUMNS = [
  { name: "Status", kind: "choice" },
  { name: "Budget", kind: "number" },
  { name: "Start", kind: "date" },
  { name: "Lead", kind: "person" },
  { name: "Topics", kind: "choices", choices: [{ name: "Shoes" }, { name: "Rain", tone: "info" }] },
];
const clients = async (rows: object[] = []) =>
  (await fx.ok(full, "create_table", { title: "Clients", columns: COLUMNS, rows })) as {
    id: string;
    rowIds: string[];
  };
const list = async (id: string, input: object = {}) =>
  fx.ok(reading, "list_table_rows", { id, ...input }) as Promise<{
    items: { id: string; title: string; values: Record<string, unknown> }[];
    total: number;
    sums: Record<string, number>;
    nextCursor: string | null;
  }>;
const names = async (id: string, input: object = {}) => (await list(id, input)).items.map((r) => r.title);

describe("tables for connected tools", () => {
  it("are made with columns and rows, and read back the way they were sent", async () => {
    const values = {
      Status: "in progress",
      Budget: 1200.5,
      Start: "2027-01-31",
      Lead: "me",
      Topics: ["Rain", "Shoes"],
    };
    const { id, rowIds } = await clients([{ title: "Acme", values }, { title: "Birch" }]);
    expect(rowIds).toHaveLength(2);
    const table = await fx.ok(reading, "get_table", { id });
    expect(table).toMatchObject({
      title: "Clients",
      rows: 2,
      inCalendar: null,
      locked: false,
      onlyMe: false,
      deletedColumns: [],
      views: [{ name: "Table", kind: "table", madeOf: null, filters: [], orderBy: null }],
    });
    expect(table.columns.map((c: { name: string }) => c.name)).toEqual(COLUMNS.map((c) => c.name));
    expect(table.columns[0].choices.map((c: { name: string }) => c.name)).toEqual([
      "To do",
      "In progress",
      "Done",
    ]);

    const read = await list(id);
    const lead = read.items[0]!.values.Lead as string;
    expect(read).toMatchObject({ total: 2, sums: { Budget: 1200.5 }, nextCursor: null });
    expect(read.items[0]).toMatchObject({
      id: rowIds[0],
      title: "Acme",
      values: { ...values, Status: "In progress", Lead: expect.any(String) },
    });
    expect(read.items[1]!.values).toEqual({});
    // What was read can be sent as it is.
    await fx.ok(full, "change_table_rows", { id, rows: [{ id: rowIds[1], values: read.items[0]!.values }] });
    expect((await list(id)).items[1]!.values).toEqual({ ...read.items[0]!.values, Lead: lead });

    // A row is a doc, and says there what it has in its table.
    expect(await fx.ok(reading, "get_doc", { id: rowIds[0] })).toMatchObject({
      title: "Acme",
      isTable: false,
      row: { tableId: id, table: "Clients", values: { Status: "In progress" } },
    });
    expect(await fx.ok(reading, "get_doc", { id })).toMatchObject({ isTable: true, row: null });
  });

  it("are found among the docs, rows only with a search", async () => {
    const { id, rowIds } = await clients([{ title: "Acme" }]);
    await fx.ok(full, "create_doc", { title: "Acme contract" });
    const found = async (input: object) =>
      (await fx.ok(reading, "list_docs", input)).items.map((d: { title: string }) => d.title).sort();
    expect(await found({})).toEqual(["Acme contract", "Clients"]);
    expect(await found({ tables: true })).toEqual(["Clients"]);
    expect(await found({ search: "acme" })).toEqual(["Acme", "Acme contract"]);
    expect(await found({ search: "acme", inside: id })).toEqual(["Acme"]);
    expect(await found({ search: "acme", tables: true })).toEqual([]);
    const row = (await fx.ok(reading, "list_docs", { search: "acme", inside: id })).items[0];
    expect(row).toMatchObject({ id: rowIds[0], isTable: false, tableId: id, parentId: id });
    // A doc in a row stands in that row, and says which table that is.
    const inRow = await fx.ok(full, "create_doc", { title: "Minutes", parentId: rowIds[0] });
    expect((await fx.ok(reading, "list_docs", { inside: rowIds[0] })).items).toEqual([
      expect.objectContaining({ id: inRow.id, parentId: rowIds[0], tableId: id }),
    ]);
    expect(await found({ inside: id })).toEqual([]);
  });

  it("need the scope docs, and one that only reads changes nothing", async () => {
    const { id } = await clients();
    for (const name of ["get_table", "list_table_rows"])
      expect(await refused(posting, name, { id }), name).toMatchObject({ code: "insufficient_scope" });
    expect(await refused(posting, "add_table_rows", { id, rows: [{ title: "x" }] })).toMatchObject({
      code: "insufficient_scope",
    });
    expect(await refused(reading, "add_table_rows", { id, rows: [{ title: "x" }] })).toMatchObject({
      code: "insufficient_scope",
    });
    expect(await list(id)).toMatchObject({ total: 0 });
  });

  it("stay away from a table somebody keeps for themselves", async () => {
    const mine = await assistant.ok("create_private_table", {
      title: "Salaries",
      columns: COLUMNS,
      rows: [{ title: "Acme", values: { Budget: 5 } }],
    });
    const { id, rowIds } = mine;
    expect(await assistant.ok("get_table", { id })).toMatchObject({ onlyMe: true, rows: 1 });
    const team = await clients();
    const row = { rowId: rowIds[0], column: "Status", rows: [rowIds[0]], linked: true };
    const calls: [string, object][] = [
      ["get_table", { id }],
      ["list_table_rows", { id }],
      ["get_doc", { id: rowIds[0] }],
      ["add_table_rows", { id, rows: [{ title: "x" }] }],
      ["change_table_rows", { id, rows: [{ id: rowIds[0], title: "x" }] }],
      ["change_table_rows", { id: team.id, rows: [{ id: rowIds[0], title: "x" }] }],
      ["link_table_rows", { id, ...row }],
      ["add_table_column", { id, name: "x", kind: "text" }],
      ["add_table_column", { id: team.id, name: "x", kind: "rows", otherTable: id }],
      ["change_table_column", { id, column: "Status", name: "x" }],
      ["change_table_choices", { id, column: "Status", choices: [] }],
      ["turn_table_column", { id, column: "Status", kind: "text" }],
      ["delete_table_column", { id, column: "Status" }],
      ["restore_table_column", { id, columnId: "x" }],
      ["add_table_view", { id, kind: "list" }],
      ["change_table_view", { id, view: "Table", name: "x" }],
      ["delete_table_view", { id, view: "Table" }],
      ["show_table_in_calendar", { id, column: "Start" }],
      ["create_table", { title: "x", parentId: id }],
    ];
    for (const [name, input] of calls)
      expect(await refused(full, name, input), name).toMatchObject({ status: 404 });
    expect((await fx.ok(reading, "list_docs", { search: "Acme" })).items).toEqual([]);
    expect(await assistant.ok("get_table", { id })).toMatchObject({ title: "Salaries", rows: 1 });
  });

  it("say what is wrong with a value, and then store none of the rows", async () => {
    const { id, rowIds } = await clients([{ title: "Acme", values: { Status: "Done", Budget: 1 } }]);
    const bad = (values: object) =>
      refused(full, "add_table_rows", { id, rows: [{ title: "Fine" }, { title: "Bad", values }] });
    expect(await bad({ Status: "Finished" })).toMatchObject({
      status: 422,
      problems: [{ field: "rows.1.values.Status", message: expect.stringContaining('"In progress"') }],
    });
    expect(await bad({ Budget: "a lot" })).toMatchObject({ problems: [{ field: "rows.1.values.Budget" }] });
    expect(await bad({ Colour: "red" })).toMatchObject({
      code: "no_column",
      problems: [{ message: expect.stringContaining('"Status"') }],
    });
    expect(await bad({ Lead: "Nobody" })).toMatchObject({ message: expect.stringContaining("Nobody") });
    expect(await bad({ Name: "x" })).toMatchObject({ message: "The name of a row is its title." });
    expect(await names(id)).toEqual(["Acme"]);

    const other = await clients([{ title: "Elsewhere" }]);
    const change = { id: rowIds[0], values: { Status: "To do", Budget: null } };
    expect(
      await refused(full, "change_table_rows", { id, rows: [change, { id: other.rowIds[0], title: "x" }] }),
    ).toMatchObject({ status: 404, problems: [{ field: "rows.1.id" }] });
    expect((await list(id)).items[0]!.values).toEqual({ Status: "Done", Budget: 1 });
    await fx.ok(full, "change_table_rows", { id, rows: [change] });
    expect((await list(id)).items[0]!.values).toEqual({ Status: "To do" });
    // A table with a wrong row is not made at all.
    expect(
      await refused(full, "create_table", {
        title: "Half",
        columns: COLUMNS,
        rows: [{ title: "x", values: { Budget: "y" } }],
      }),
    ).toMatchObject({ status: 422 });
    expect((await fx.ok(reading, "list_docs", { search: "Half" })).items).toEqual([]);
  });

  it("give the rows of a view, or those that fit filters of the caller, page by page", async () => {
    const { id } = await clients([
      { title: "Acme", values: { Status: "Done", Budget: 3, Lead: "me", Start: "2020-01-01" } },
      { title: "Birch", values: { Status: "To do", Budget: 9 } },
      { title: "Cedar", values: { Status: "Done", Budget: 5 } },
    ]);
    await fx.ok(full, "add_table_view", {
      id,
      kind: "board",
      name: "Finished",
      filters: [{ column: "Status", how: "any_of", value: ["Done"] }],
      orderBy: "Budget",
      descending: true,
      hidden: ["Topics"],
    });
    expect((await fx.ok(reading, "get_table", { id })).views[1]).toMatchObject({
      name: "Finished",
      kind: "board",
      madeOf: "Status",
      hidden: ["Topics"],
      filters: [{ column: "Status", how: "any_of", value: ["Done"] }],
      orderBy: "Budget",
      descending: true,
    });
    expect(await names(id, { view: "finished" })).toEqual(["Cedar", "Acme"]);
    expect(await names(id, { view: "Finished", descending: false })).toEqual(["Acme", "Cedar"]);
    const filter = (column: string, how: string, value?: unknown) => ({ filters: [{ column, how, value }] });
    expect(await names(id, filter("Lead", "any_of", ["me"]))).toEqual(["Acme"]);
    expect(await names(id, filter("Start", "before", "today"))).toEqual(["Acme"]);
    expect(await names(id, filter("Name", "contains", "ced"))).toEqual(["Cedar"]);
    expect(await names(id, filter("Budget", "over", 4))).toEqual(["Birch", "Cedar"]);
    expect(await names(id, { search: "bir" })).toEqual(["Birch"]);
    expect(
      await refused(reading, "list_table_rows", { id, ...filter("Budget", "contains", "4") }),
    ).toMatchObject({
      status: 422,
      code: "filter",
      problems: [{ message: expect.stringContaining("is, over, under") }],
    });
    expect(await refused(reading, "list_table_rows", { id, view: "Mine" })).toMatchObject({
      status: 404,
      problems: [{ message: 'It has "Table", "Finished".' }],
    });

    const first = await list(id, { limit: 2 });
    expect(first).toMatchObject({ total: 3, sums: { Budget: 17 }, nextCursor: expect.any(String) });
    expect(await names(id, { limit: 2, cursor: first.nextCursor })).toEqual(["Cedar"]);
    expect(await refused(reading, "list_table_rows", { id, cursor: "x" })).toMatchObject({ status: 400 });
    // Over the REST API each filter is a JSON object in the address.
    const query = new URLSearchParams([
      ["filters", '{"column":"Budget","how":"over","value":4}'],
      ["filters", "{broken"],
    ]);
    const operation = EVERYTHING.find((o) => o.name === "list_table_rows")!;
    expect(queryInput(operation, query)).toEqual({
      filters: [{ column: "Budget", how: "over", value: 4 }, "{broken"],
    });
  });
});

describe("the columns and views of a table", () => {
  it("are added, renamed, moved and taken away by name", async () => {
    const { id } = await clients();
    const made = await fx.ok(full, "add_table_column", { id, name: "Notes", kind: "text", before: "Budget" });
    const now = async () =>
      (await fx.ok(reading, "get_table", { id })).columns.map((c: { name: string }) => c.name);
    expect(await now()).toEqual(["Status", "Notes", "Budget", "Start", "Lead", "Topics"]);
    await fx.ok(full, "change_table_column", { id, column: made.columnId, name: "Remarks", before: null });
    expect(await now()).toEqual(["Status", "Budget", "Start", "Lead", "Topics", "Remarks"]);
    expect(await refused(full, "add_table_column", { id, name: "remarks", kind: "text" })).toMatchObject({
      status: 409,
    });
    expect(
      await refused(full, "add_table_column", { id, name: "x", kind: "text", choices: [{ name: "y" }] }),
    ).toMatchObject({ status: 400 });
    expect(await refused(full, "change_table_column", { id, column: "Name", name: "x" })).toMatchObject({
      code: "name_column",
    });

    await fx.ok(full, "change_table_view", { id, view: "Table", name: "All", orderBy: "Budget" });
    await fx.ok(full, "add_table_view", { id, kind: "list", name: "Short" });
    await fx.ok(full, "change_table_view", { id, view: "Short", before: "All" });
    const views = async () => (await fx.ok(reading, "get_table", { id })).views;
    expect((await views()).map((v: { name: string }) => v.name)).toEqual(["Short", "All"]);
    await fx.ok(full, "change_table_view", { id, view: "All", descending: true });
    expect((await views())[1]).toMatchObject({ orderBy: "Budget", descending: true });
    await fx.ok(full, "change_table_view", { id, view: "All", orderBy: null });
    expect((await views())[1]).toMatchObject({ orderBy: null });
    expect(await refused(full, "change_table_view", { id, view: "All", descending: true })).toMatchObject({
      problems: [{ field: "orderBy" }],
    });
    await fx.ok(full, "delete_table_view", { id, view: "Short" });
    expect(await refused(full, "delete_table_view", { id, view: "All" })).toMatchObject({
      code: "last_view",
    });

    await fx.ok(full, "show_table_in_calendar", { id, column: "Start" });
    expect((await fx.ok(reading, "get_table", { id })).inCalendar).toBe("Start");
    await fx.ok(full, "show_table_in_calendar", { id, column: null });
    expect((await fx.ok(reading, "get_table", { id })).inCalendar).toBeNull();
    expect(await refused(full, "show_table_in_calendar", { id, column: "Budget" })).toMatchObject({
      code: "no_date",
    });
  });

  it("lose no value without a word, and come back for a day", async () => {
    const { id } = await clients([
      { title: "Acme", values: { Status: "Done", Budget: 3 } },
      { title: "Birch", values: { Status: "To do" } },
    ]);
    const choices = [{ name: "Done", tone: "crit" }, { name: "Later" }];
    expect(await refused(full, "change_table_choices", { id, column: "Status", choices })).toMatchObject({
      code: "values_lost",
      message: expect.stringContaining("1 of 2 values"),
      problems: [{ field: "loseValues" }],
    });
    expect((await list(id)).items[1]!.values).toEqual({ Status: "To do" });
    const change = { id, column: "Status", choices, loseValues: true };
    expect(await fx.ok(full, "change_table_choices", change)).toMatchObject({ lost: 1 });
    expect((await list(id)).items.map((r) => r.values)).toEqual([{ Status: "Done", Budget: 3 }, {}]);

    expect(await refused(full, "turn_table_column", { id, column: "Status", kind: "date" })).toMatchObject({
      code: "values_lost",
    });
    const turned = await fx.ok(full, "turn_table_column", { id, column: "Status", kind: "text" });
    expect(turned.lost).toBe(0);
    expect((await fx.ok(reading, "get_table", { id })).columns[0]).toMatchObject({
      name: "Status",
      kind: "text",
    });
    await fx.ok(full, "restore_table_column", { id, columnId: turned.restoreId });
    expect((await fx.ok(reading, "get_table", { id })).columns[0]).toMatchObject({ kind: "choice" });

    const gone = await fx.ok(full, "delete_table_column", { id, column: "Budget" });
    expect(gone.lost).toBe(1);
    expect((await fx.ok(reading, "get_table", { id })).deletedColumns).toContainEqual(
      expect.objectContaining({ id: gone.restoreId, name: "Budget" }),
    );
    await fx.ok(full, "restore_table_column", { id, columnId: gone.restoreId });
    expect((await list(id)).items[0]!.values).toMatchObject({ Budget: 3 });
  });

  it("link the rows of two tables", async () => {
    const { id, rowIds } = await clients([{ title: "Acme" }]);
    const projects = await fx.ok(full, "create_table", {
      title: "Projects",
      columns: [{ name: "Client", kind: "rows", otherTable: id }],
      rows: [{ title: "Website" }],
    });
    const link = { id: projects.id, rowId: projects.rowIds[0], column: "Client", rows: rowIds };
    await fx.ok(full, "link_table_rows", { ...link, linked: true });
    expect((await list(id)).items[0]!.values).toEqual({
      Projects: [{ id: projects.rowIds[0], title: "Website" }],
    });
    expect(
      await refused(full, "change_table_rows", {
        id,
        rows: [{ id: rowIds[0], values: { Projects: [projects.rowIds[0]] } }],
      }),
    ).toMatchObject({ message: expect.stringContaining("link_table_rows") });
    await fx.ok(full, "link_table_rows", { ...link, linked: false });
    expect((await list(id)).items[0]!.values).toEqual({});
    expect(await refused(full, "link_table_rows", { ...link, id, linked: true })).toMatchObject({
      status: 404,
    });
  });
});

describe("cards about tables", () => {
  const field = (
    about: { fields: { label: string; before: string | null; after: string }[] },
    label: string,
  ) => about.fields.find((f) => f.label === label);

  it("show a new table and new rows in words, and store nothing", async () => {
    const input = {
      title: "Clients",
      columns: COLUMNS.slice(0, 2),
      rows: [{ title: "Acme", values: { Budget: 3 } }, { title: "Birch" }],
    };
    const about = await assistant.card("create_table", input);
    expect(about).toMatchObject({ item: null, link: null, destructive: false });
    expect(about.fields).toEqual([
      { label: "Name", before: null, after: "Clients" },
      {
        label: "Columns",
        before: null,
        after: "Status: One choice, To do (Grey), In progress (Blue), Done (Green)\nBudget: Number",
      },
      { label: "New rows: 2", before: null, after: "Acme. Budget: 3\nBirch" },
    ]);
    expect((await fx.ok(reading, "list_docs")).items).toEqual([]);

    const { id } = await clients();
    const row = await assistant.card("add_table_rows", {
      id,
      rows: [{ title: "Acme", values: { status: "done", Lead: "me" } }],
    });
    expect(row).toMatchObject({ item: "Clients", link: `/docs/${id}` });
    expect(row.fields).toHaveLength(1);
    expect(row.fields[0]).toMatchObject({
      label: "New row",
      after: expect.stringMatching(/^Acme\nStatus: Done\nLead: /),
    });
    expect((await list(id)).total).toBe(0);
  });

  it("show the cells of rows as they are and as they would be", async () => {
    const { id, rowIds } = await clients([
      { title: "Acme", values: { Status: "To do", Budget: 3 } },
      { title: "Birch", values: { Status: "To do" } },
    ]);
    const one = await assistant.card("change_table_rows", {
      id,
      rows: [{ id: rowIds[0], title: "Acme Ltd", values: { Status: "Done", Budget: 3 } }],
    });
    expect(one).toMatchObject({ item: '"Acme" in Clients', link: `/docs/${rowIds[0]}`, destructive: true });
    expect(one.fields).toEqual([
      { label: "Name", before: "Acme", after: "Acme Ltd" },
      { label: "Status", before: "To do", after: "Done" },
    ]);
    const both = await assistant.card("change_table_rows", {
      id,
      rows: rowIds.map((row) => ({ id: row, values: { Status: "Done", Budget: null } })),
    });
    expect(both).toMatchObject({ item: "Clients" });
    expect(both.fields).toEqual([
      { label: "Acme", before: "Status: To do\nBudget: 3", after: "Status: Done\nBudget: Empty" },
      { label: "Birch", before: "Status: To do", after: "Status: Done" },
    ]);
    expect((await list(id)).items[0]!.values).toEqual({ Status: "To do", Budget: 3 });
  });

  it("say what goes with a column, and are not shown for what would be refused", async () => {
    const { id, rowIds } = await clients([{ title: "Acme", values: { Status: "Done" } }]);
    await fx.ok(full, "change_table_view", {
      id,
      view: "Table",
      filters: [{ column: "Status", how: "any_of", value: ["Done"] }],
    });
    const about = await assistant.card("delete_table_column", { id, column: "status" });
    expect(about.item).toBe('"Status" in Clients');
    expect(field(about, "Deleted")!.after).toContain("Status: One choice");
    expect(field(about, 'Filters, in the view "Table"')).toEqual({
      label: 'Filters, in the view "Table"',
      before: "Status is Done",
      after: "",
    });
    expect(field(about, "Values that are lost")!.after).toBe("In 1 row. They can be brought back for a day.");

    const turn = { id, column: "Status", kind: "date" };
    await expect(assistant.card("turn_table_column", turn)).rejects.toThrow("values_lost");
    const agreed = await assistant.card("turn_table_column", { ...turn, loseValues: true });
    expect(field(agreed, "Kind")).toEqual({ label: "Kind", before: "One choice", after: "Date" });
    const choices = await assistant.card("change_table_choices", {
      id,
      column: "Status",
      choices: [{ name: "Done", tone: "warn" }],
    });
    expect(field(choices, "Choices")).toEqual({
      label: "Choices",
      before: "To do (Grey)\nIn progress (Blue)\nDone (Green)",
      after: "Done (Yellow)",
    });
    const view = await assistant.card("add_table_view", {
      id,
      kind: "board",
      name: "Pipeline",
      hidden: ["Lead"],
    });
    expect(field(view, "New view")!.after).toBe("Pipeline: Board\nMade of: Status\nHidden columns: Lead");
    const calendar = await assistant.card("show_table_in_calendar", { id, column: "Start" });
    expect(calendar.fields).toEqual([
      { label: "In the Calendar", before: "Not in it", after: "On the day in Start" },
    ]);

    // A row and a table are docs for everything else.
    const inRow = await fx.ok(full, "create_doc", { title: "Minutes", parentId: rowIds[0] });
    const gone = await assistant.card("delete_doc", { id });
    expect(field(gone, "Its rows")!.after).toBe("1, deleted with it");
    expect(field(gone, "Docs inside it")!.after).toBe("1, deleted with it");
    const row = await assistant.card("delete_doc", { id: rowIds[0] });
    expect(row.item).toBe('"Acme" in Clients');
    expect(field(row, "Docs inside it")!.after).toBe("1, deleted with it");
    expect(inRow.id).toBeTruthy();
    await fx.ok(full, "delete_doc", { id: rowIds[0] });
    expect((await assistant.card("undelete_doc", { id: rowIds[0] })).item).toBe('"Acme" in Clients');
    expect(await names(id)).toEqual([]);
    await fx.ok(full, "undelete_doc", { id: rowIds[0] });
    expect(await names(id)).toEqual(["Acme"]);
  });

  it("show the values that a version of a row brings back", async () => {
    const { id, rowIds } = await clients([{ title: "Acme", values: { Budget: 3 } }]);
    await fx.ok(full, "change_table_rows", { id, rows: [{ id: rowIds[0], values: { Budget: 4 } }] });
    const other = await fx.assistant("writer");
    await other.ok("change_table_rows", { id, rows: [{ id: rowIds[0], values: { Budget: 5 } }] });
    const [version] = (await fx.ok(reading, "list_doc_versions", { id: rowIds[0] })).items;
    const read = await fx.ok(reading, "read_doc_version", { id: rowIds[0], versionId: version.id });
    expect(read.values).toEqual({ Budget: 4 });
    const about = await assistant.card("restore_doc_version", { id: rowIds[0], versionId: version.id });
    expect(field(about, "In the table")).toEqual({
      label: "In the table",
      before: "Budget: 5",
      after: "Budget: 4",
    });
    await assistant.ok("restore_doc_version", { id: rowIds[0], versionId: version.id });
    expect((await list(id)).items[0]!.values).toEqual({ Budget: 4 });
  });
});
