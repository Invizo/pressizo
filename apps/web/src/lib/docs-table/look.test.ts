import type { Column } from "@studio/core/docs/table/columns";
import type { CellNames, TableRow } from "@studio/core/docs/table/rows";
import { describe, expect, it } from "vitest";
import { dayLabel } from "../day-label";
import { byGroup, cellWords, nextSpot, numberLabel, siteLabel } from "./look";

const blog = "blog:5f0c2f7e-8d7b-4a55-9a4b-0d4f3c1a2b3c";
const names: CellNames = {
  people: { p: { state: "ok", name: "Mia" }, gone: { state: "gone" } },
  blog: {
    "5f0c2f7e-8d7b-4a55-9a4b-0d4f3c1a2b3c": {
      state: "ok",
      title: "Our autumn sale",
      status: "scheduled",
      app: "shop",
      scheduledAt: null,
    },
  },
  social: {},
};
const row = (values: TableRow["values"], links: TableRow["links"] = {}): TableRow => ({
  id: "r",
  title: "Row",
  values,
  links,
  hasText: false,
  locked: false,
  updatedAt: "",
});
const says = (column: Omit<Column, "id" | "name">, value: TableRow["values"][string]) =>
  cellWords({ id: "c", name: "C", ...column }, row({ c: value }), names, "2026-12-29");

describe("what a cell says", () => {
  it("fits its kind", () => {
    expect(says({ kind: "number" }, 1234567.5)).toBe("1,234,567.5");
    expect(says({ kind: "date" }, "2026-12-24")).toBe("Thu 24 Dec");
    expect(says({ kind: "date" }, "2027-01-04")).toBe("Mon 4 Jan 2027");
    expect(says({ kind: "person" }, "p")).toBe("Mia");
    expect(says({ kind: "person" }, "gone")).toBe("Somebody who left");
    expect(says({ kind: "post" }, blog)).toBe("Our autumn sale");
    expect(says({ kind: "tick" }, true)).toBe("Yes");
    expect(says({ kind: "choice", choices: [{ id: "a", name: "Open", tone: "info" }] }, "a")).toBe("Open");
  });
  it("names the linked rows, and how many more there are", () => {
    const column: Column = { id: "c", name: "C", kind: "rows" };
    const links = {
      c: {
        rows: [
          { id: "x", title: "Berlin" },
          { id: "y", title: "" },
        ],
        total: 4,
      },
    };
    expect(cellWords(column, row({}, links), names, "2026-12-29")).toBe("Berlin, Without a name, 2 more");
    expect(cellWords(column, row({}), names, "2026-12-29")).toBe("");
  });
  it("shows an address without what every address has", () => {
    expect(siteLabel("https://www.example.com/")).toBe("example.com");
    expect(siteLabel("http://example.com/shop?a=1")).toBe("example.com/shop?a=1");
  });
  it("keeps small numbers small", () => {
    expect(numberLabel(-0.05)).toBe("-0.05");
    expect(dayLabel("2026-01-01", "2026-12-29")).toBe("Thu 1 Jan");
  });
});

describe("keys between cells", () => {
  const go = (key: string, r: string, c: string, whole = false) =>
    nextSpot(key, { row: r, column: c }, ["1", "2", "3"], ["name", "a", "b"], whole);
  it("move one cell, and stop at the edges", () => {
    expect(go("ArrowDown", "1", "a")).toEqual({ row: "2", column: "a" });
    expect(go("ArrowDown", "3", "a")).toBeNull();
    expect(go("ArrowUp", "1", "a")).toBeNull();
    expect(go("ArrowLeft", "1", "name")).toBeNull();
    expect(go("End", "2", "name")).toEqual({ row: "2", column: "b" });
    expect(go("End", "1", "name", true)).toEqual({ row: "3", column: "b" });
    expect(go("Home", "3", "b", true)).toEqual({ row: "1", column: "name" });
  });
  it("go on to the next row with Tab", () => {
    expect(go("Tab", "1", "b")).toEqual({ row: "2", column: "name" });
    expect(go("Tab", "3", "b")).toBeNull();
    expect(go("ShiftTab", "2", "name")).toEqual({ row: "1", column: "b" });
    expect(go("ShiftTab", "1", "name")).toBeNull();
    expect(go("Tab", "gone", "a")).toBeNull();
  });
});

describe("rows on a board", () => {
  it("stand where their value is now, and the numbers follow", () => {
    const column: Column = { id: "s", name: "Status", kind: "choice", choices: [] };
    const at = (id: string, value: string | null, group?: string | null) => ({
      ...row(value ? { s: value } : {}),
      id,
      ...(group === undefined ? {} : { group }),
    });
    const groups = byGroup(
      // One was moved here, one was added here, and one is where the server has it.
      [at("1", "b", "a"), at("2", "a"), at("3", null, null)],
      column,
      [
        { key: "a", total: 60 },
        { key: null, total: 1 },
      ],
    );
    expect(groups.get("a")).toMatchObject({ total: 60, rows: [{ id: "2" }] });
    expect(groups.get("b")).toMatchObject({ total: 1, rows: [{ id: "1" }] });
    expect(groups.get(null)).toMatchObject({ total: 1, rows: [{ id: "3" }] });
  });
});
