import type { TableLook } from "@studio/core/docs/table/look";
import type { TableRow } from "@studio/core/docs/table/rows";
import type { TableInfo } from "@studio/core/docs/table/tables";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocAnswer } from "../docs-api";
import { rowWith, TableStore, type LookQuery, type TablePort } from "./store";

const view = (id: string, kind: "table" | "board" = "table") => ({
  id,
  kind,
  name: id,
  hidden: [],
  filters: [],
  sort: null,
  group: null,
  date: null,
});
const table: TableInfo = {
  id: "t",
  title: "Partners",
  columns: [{ id: "budget", kind: "number", name: "Budget" }],
  views: [view("all"), view("mine"), view("board", "board")],
  calendarColumn: null,
  revision: 0,
  locked: false,
  privateToMe: false,
};
const row = (id: string, values: TableRow["values"] = {}): TableRow => ({
  id,
  title: `Row ${id}`,
  values,
  links: {},
  hasText: false,
  locked: false,
  updatedAt: "2026-12-29T10:00:00.000Z",
});
const names = { people: {}, blog: {}, social: {} };
const ok = <T>(data: T): DocAnswer<T> => ({ ok: true, data });
const no = (status: number, message: string): DocAnswer<never> => ({
  ok: false,
  status,
  code: "",
  message,
  data: {},
});

/** A server with one table. `hold()` keeps the next answers back until they are let go. */
function server(rows: TableRow[]) {
  const it = {
    rows: [...rows],
    stamp: 1,
    asked: [] as LookQuery[],
    offline: false,
    refuse: null as string | null,
    gates: [] as (() => void)[],
    slow: false,
    outside: null as TableRow | null,
  };
  const gate = () => (it.slow ? new Promise<void>((go) => it.gates.push(go)) : Promise.resolve());
  const look = (query: LookQuery): TableLook => {
    const found = it.rows.filter((r) => r.title.includes(query.search));
    return {
      table,
      view: query.view ?? "all",
      stamp: String(it.stamp),
      kind: "rows",
      rows: found.slice(query.offset, query.offset + 100),
      names,
      total: found.length,
      sums: {},
    };
  };
  const port: TablePort = {
    look: async (query) => {
      it.asked.push(query);
      const answer = look(query);
      await gate();
      return it.offline ? no(0, "No connection") : ok(answer);
    },
    stamp: async () => ok({ stamp: String(it.stamp) }),
    change: async () => ok({ ok: true, table }),
    add: async (given) => {
      const made = { ...row(`new${it.rows.length}`), title: given.title ?? "" };
      it.stamp += 1;
      if (it.outside === null) it.rows.push(made);
      return ok({ row: made, names, inView: it.outside === null });
    },
    set: async (id, change) => {
      await gate();
      if (it.offline) return no(0, "No connection");
      if (it.refuse) return no(422, it.refuse);
      it.stamp += 1;
      it.rows = it.rows.map((r) => (r.id === id ? rowWith(r, change) : r));
      return ok({ row: it.rows.find((r) => r.id === id)!, names });
    },
  };
  return { it, port, first: look({ view: "all", search: "", month: null, offset: 0 }) };
}
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("an open table", () => {
  it("shows what somebody writes at once, and what the server made of it later", async () => {
    const { it: s, port, first } = server([row("a", { budget: 1 })]);
    const store = new TableStore(port, { first });
    store.start();
    s.slow = true;
    const done = store.set("a", { values: { budget: 2 } });
    expect(store.get().rows[0]!.values).toEqual({ budget: 2 });
    expect(store.unsent).toBe(true);
    s.slow = false;
    s.gates.forEach((go) => go());
    expect(await done).toBeNull();
    await wait(400);
    expect(store.get().rows[0]!.values).toEqual({ budget: 2 });
    expect(s.asked).toHaveLength(1);
    store.stop();
  });

  it("keeps a value that was written after the rows were asked for", async () => {
    const { it: s, port, first } = server([row("a", { budget: 1 })]);
    const store = new TableStore(port, { first });
    store.start();
    s.slow = true;
    void store.refresh();
    s.slow = false;
    // Written and answered while the older rows are still on their way.
    expect(await store.set("a", { values: { budget: 5 } })).toBeNull();
    s.gates.forEach((go) => go());
    await wait();
    expect(store.get().rows[0]!.values).toEqual({ budget: 5 });
    store.stop();
  });

  it("sends the changes of a row in their order", async () => {
    const { it: s, port, first } = server([row("a")]);
    const store = new TableStore(port, { first });
    store.start();
    void store.set("a", { title: "One" });
    void store.set("a", { title: "Two" });
    await store.set("a", { title: "Three" });
    expect(s.rows[0]!.title).toBe("Three");
    expect(store.get().rows[0]!.title).toBe("Three");
    store.stop();
  });

  it("takes a value back that the server refuses, and says why", async () => {
    const { it: s, port, first } = server([row("a", { budget: 1 })]);
    const store = new TableStore(port, { first });
    store.start();
    s.refuse = "This table is locked.";
    expect(await store.set("a", { values: { budget: 2 } })).toBe("This table is locked.");
    expect(store.get().rows[0]!.values).toEqual({ budget: 1 });
    store.stop();
  });

  it("keeps what it could not send and tries again", async () => {
    const { it: s, port, first } = server([row("a", { budget: 1 })]);
    const store = new TableStore(port, { first });
    store.start();
    s.offline = true;
    const done = store.set("a", { values: { budget: null } });
    await wait();
    expect(store.get()).toMatchObject({ waiting: true, rows: [{ values: {} }] });
    s.offline = false;
    await wait(5_000);
    expect(await done).toBeNull();
    expect(store.get().waiting).toBe(false);
    expect(s.rows[0]!.values).toEqual({});
    store.stop();
  });

  it("reads the rows again when somebody else changed the table, but not while a cell is open", async () => {
    const { it: s, port, first } = server([row("a")]);
    const store = new TableStore(port, { first });
    store.start();
    await wait(4_000);
    expect(s.asked).toHaveLength(0);
    s.rows.push(row("b"));
    s.stamp += 1;
    store.hold(true);
    await wait(8_000);
    expect(store.get().rows).toHaveLength(1);
    store.hold(false);
    await wait(4_000);
    expect(store.get().rows).toHaveLength(2);
    store.setHidden(true);
    s.stamp += 1;
    await wait(20_000);
    expect(s.asked).toHaveLength(1);
    store.stop();
  });

  it("asks page by page, and again for as many pages as were open", async () => {
    const many = Array.from({ length: 250 }, (_, n) => row(String(n)));
    const { it: s, port, first } = server(many);
    const store = new TableStore(port, { first });
    store.start();
    expect(store.get().rows).toHaveLength(100);
    await store.more();
    expect(store.get().rows).toHaveLength(200);
    await store.more();
    expect(store.get().rows).toHaveLength(250);
    s.asked.length = 0;
    await store.refresh();
    expect(s.asked.map((q) => q.offset)).toEqual([0, 100, 200]);
    store.stop();
  });

  it("shows the newest question only", async () => {
    const { it: s, port, first } = server([row("a"), row("b")]);
    const store = new TableStore(port, { first });
    store.start();
    s.slow = true;
    store.find("a");
    store.find("Row b");
    expect(store.get().loading).toBe(true);
    s.gates.reverse().forEach((go) => go());
    await wait();
    expect(store.get()).toMatchObject({ loading: false, rows: [{ id: "b" }] });
    store.stop();
  });

  it("keeps a new row in sight that the filters do not let through, and says so", async () => {
    const { it: s, port, first } = server([row("a")]);
    const store = new TableStore(port, { first });
    store.start();
    s.outside = row("x");
    const made = await store.add({ title: "Outside" });
    expect(made).toMatchObject({ ok: true, inView: false });
    await wait(400);
    const { rows, apart } = store.get();
    expect(rows.map((r) => r.title)).toEqual(["Row a", "Outside"]);
    expect([...apart]).toEqual([rows[1]!.id]);
    store.show("mine");
    await wait();
    expect(store.get().rows.map((r) => r.id)).toEqual(["a"]);
    store.stop();
  });

  it("takes a deleted row away at once, also when older rows arrive after that", async () => {
    const { it: s, port, first } = server([row("a"), row("b")]);
    const store = new TableStore(port, { first });
    store.start();
    s.slow = true;
    void store.refresh();
    s.rows = [row("b")];
    store.forget("a");
    s.slow = false;
    s.gates.forEach((go) => go());
    await wait();
    expect(store.get().rows.map((r) => r.id)).toEqual(["b"]);
    await wait(400);
    s.rows = [row("a"), row("b")];
    await store.refresh();
    expect(store.get().rows).toHaveLength(2);
    store.stop();
  });

  it("says that a table is gone, and keeps the rows it has when the connection is", async () => {
    const { it: s, port, first } = server([row("a")]);
    const store = new TableStore(port, { first });
    store.start();
    s.offline = true;
    await store.refresh();
    expect(store.get()).toMatchObject({ trouble: null, rows: [{ id: "a" }] });
    store.show("mine");
    await wait();
    expect(store.get().trouble).toBe("No connection");
    port.look = async () => no(404, "Gone");
    await store.refresh();
    expect(store.get().trouble).toBe("gone");
    store.stop();
  });
});

describe("a row with a change", () => {
  it("has links added and taken away, and their number", () => {
    const linked = { ...row("a"), links: { p: { rows: [{ id: "x", title: "X" }], total: 1 } } };
    const next = rowWith(linked, { links: { column: "p", add: [{ id: "y", title: "Y" }], remove: ["x"] } });
    expect(next.links.p).toEqual({ rows: [{ id: "y", title: "Y" }], total: 1 });
    expect(
      rowWith(row("a"), { links: { column: "p", add: [{ id: "y", title: "Y" }], remove: [] } }).links.p,
    ).toEqual({ rows: [{ id: "y", title: "Y" }], total: 1 });
  });
});
