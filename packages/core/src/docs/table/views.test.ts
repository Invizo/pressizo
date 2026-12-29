import { describe, expect, it } from "vitest";
import type { Column } from "./columns";
import { heldView, readFilter, readFilters, rowFor, viewsUsing, type View } from "./views";

const ME = "11111111-1111-4111-8111-111111111111";
const columns: Column[] = [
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
  { id: "site0001", kind: "link", name: "Site" },
  { id: "tags0001", kind: "choices", name: "Tags", choices: [{ id: "big00001", name: "Big", tone: "warn" }] },
];
const view = (change: Partial<View>): View => ({
  id: "view0001",
  kind: "table",
  name: "All",
  hidden: [],
  filters: [],
  sort: null,
  group: null,
  date: null,
  ...change,
});

describe("a filter", () => {
  it("fits its column", () => {
    expect(readFilter(columns, { column: "stage001", how: "any_of", value: ["done0001"] })).toEqual({
      column: "stage001",
      how: "any_of",
      value: ["done0001"],
    });
    expect(readFilter(columns, { column: "who00001", how: "any_of", value: "me" })?.value).toEqual(["me"]);
    expect(readFilter(columns, { column: "day00001", how: "before", value: "today" })?.value).toBe("today");
    expect(readFilter(columns, { column: "cost0001", how: "over", value: "1,200" })?.value).toBe(1200);
    expect(readFilter(columns, { column: "site0001", how: "contains", value: "exam" })?.value).toBe("exam");
    expect(readFilter(columns, { column: "name", how: "empty", value: "left out" })).toEqual({
      column: "name",
      how: "empty",
    });
  });
  it.each([
    [{ column: "gone", how: "is", value: "x" }],
    [{ column: "stage001", how: "contains", value: "Do" }],
    [{ column: "stage001", how: "any_of", value: ["gone"] }],
    [{ column: "stage001", how: "any_of", value: [] }],
    [{ column: "cost0001", how: "over", value: "much" }],
    [{ column: "cost0001", how: "over" }],
    [{ column: "who00001", how: "any_of", value: ["'; drop table docs"] }],
    ["stage001"],
  ])("is refused when it does not: %j", (given) => expect(readFilter(columns, given)).toBeNull());
  it("is one of ten at most", () => {
    const one = { column: "name", how: "empty" };
    expect(readFilters(columns, Array(10).fill(one))).toHaveLength(10);
    expect(readFilters(columns, Array(11).fill(one))).toBeNull();
  });
});

describe("a view whose column is gone", () => {
  const busy = view({
    kind: "board",
    hidden: ["cost0001"],
    filters: [
      { column: "cost0001", how: "over", value: 5 },
      { column: "stage001", how: "any_of", value: ["done0001", "gone"] },
    ],
    sort: { column: "cost0001", down: true },
    group: "stage001",
    date: "day00001",
  });
  it("works without it", () => {
    expect(
      heldView(
        busy,
        columns.filter((c) => c.id !== "cost0001"),
      ),
    ).toEqual({
      ...busy,
      hidden: [],
      filters: [{ column: "stage001", how: "any_of", value: ["done0001"] }],
      sort: null,
    });
  });
  it("is named", () => {
    const all = [busy, view({ id: "view0002", hidden: ["cost0001"] })];
    expect(viewsUsing(all, "cost0001").map((v) => v.id)).toEqual(["view0001"]);
    expect(viewsUsing(all, "who00001")).toEqual([]);
  });
});

it("a new row gets what the filters ask for", () => {
  expect(
    rowFor(
      [
        { column: "stage001", how: "any_of", value: ["done0001", "planned1"] },
        { column: "who00001", how: "any_of", value: ["me"] },
        { column: "day00001", how: "is", value: "today" },
        { column: "paid0001", how: "on" },
        { column: "tags0001", how: "any_of", value: ["big00001"] },
        { column: "cost0001", how: "over", value: 5 },
        { column: "name", how: "contains", value: "Fair" },
        { column: "site0001", how: "contains", value: "example" },
      ],
      columns,
      ME,
      "2027-01-04",
    ),
  ).toEqual({
    title: "Fair",
    values: {
      stage001: "done0001",
      who00001: ME,
      day00001: "2027-01-04",
      paid0001: true,
      tags0001: ["big00001"],
    },
  });
});
