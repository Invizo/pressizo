import type { CellValue } from "@studio/core/docs/table/columns";
import type { TableChange, TableChanged } from "@studio/core/docs/table/change";
import type { TableLook } from "@studio/core/docs/table/look";
import type { BoardGroup, CellNames, RowsPage, TableRow } from "@studio/core/docs/table/rows";
import type { TableInfo } from "@studio/core/docs/table/tables";
import { TABLE_LIMITS } from "@studio/core/docs/table/columns";
import type { DocAnswer } from "../docs-api";

/**
 * One open table. What the member writes shows at once and goes to the server one after the other. The page asks every
 * few seconds whether something changed in the table, and reads the rows again only then.
 */

export type LookQuery = {
  view: string | null;
  search: string;
  month: string | null;
  offset: number;
  /** One column of a board, null for the rows without a value. */
  group?: string | null;
};
export type RowChange = {
  title?: string;
  /** By column. Null empties a cell. */
  values?: Record<string, CellValue | null>;
  /** Rows of another table that are linked or not any more. */
  links?: { column: string; add: { id: string; title: string }[]; remove: string[] };
};
export type RowAnswer = { row: TableRow; names: CellNames };
export type TablePort = {
  look: (query: LookQuery) => Promise<DocAnswer<TableLook>>;
  stamp: () => Promise<DocAnswer<{ stamp: string }>>;
  change: (change: TableChange, trial: boolean) => Promise<DocAnswer<TableChanged>>;
  add: (
    row: { title?: string; values?: Record<string, CellValue> },
    view: string | null,
  ) => Promise<DocAnswer<RowAnswer & { inView: boolean }>>;
  set: (row: string, change: RowChange) => Promise<DocAnswer<RowAnswer>>;
};

type Shown =
  | { kind: "rows"; total: number; sums: RowsPage["sums"] }
  | { kind: "board"; groups: BoardGroup[] }
  | { kind: "calendar"; month: string; more: number; undatedTotal: number }
  | { kind: "column_needed" };
export type TableState = {
  /** Null until the first answer came. */
  table: TableInfo | null;
  /** The view the member chose, and the one whose rows are here. They differ while the rows are on their way. */
  view: string | null;
  shownView: string | null;
  shown: Shown | null;
  rows: TableRow[];
  /** Rows that were added here and that the filters of the view do not let through. */
  apart: ReadonlySet<string>;
  names: CellNames;
  search: string;
  loading: boolean;
  /** "gone", or why the rows could not be read. */
  trouble: string | null;
  /** Something could not be sent, and is tried again. */
  waiting: boolean;
};

type Write = {
  row: string;
  change: RowChange;
  /** When the server had it, on the clock below. Null while it is on its way. */
  done: number | null;
  settle: (problem: string | null) => void;
};
type Look = { shown: Shown; view: string; stamp: string; rows: (TableRow & { group?: string | null })[] };

const POLL = 4_000;
const AGAIN = 5_000;
const NOBODY: CellNames = { people: {}, blog: {}, social: {} };

const joined = (a: CellNames, b: CellNames): CellNames => ({
  people: { ...a.people, ...b.people },
  blog: { ...a.blog, ...b.blog },
  social: { ...a.social, ...b.social },
});
const once = <T extends { id: string }>(rows: T[]): T[] => [...new Map(rows.map((r) => [r.id, r])).values()];

/** A row with something in it changed, as the server will answer. */
export function rowWith<T extends TableRow>(row: T, { title, values, links }: RowChange): T {
  const next: T = { ...row, title: title ?? row.title };
  if (values) {
    next.values = { ...row.values };
    for (const [column, value] of Object.entries(values))
      if (value === null) delete next.values[column];
      else next.values[column] = value;
  }
  if (links) {
    const { column, add, remove } = links;
    const now = row.links[column] ?? { rows: [], total: 0 };
    const left = now.rows.filter((r) => !remove.includes(r.id));
    const fresh = add.filter((a) => !left.some((r) => r.id === a.id));
    next.links = {
      ...row.links,
      [column]: {
        rows: [...left, ...fresh],
        total: now.total - (now.rows.length - left.length) + fresh.length,
      },
    };
  }
  return next;
}

export class TableStore {
  private readonly listeners = new Set<() => void>();
  private table: TableInfo | null = null;
  private look: Look | null = null;
  private names: CellNames = NOBODY;
  private view: string | null;
  private search = "";
  private month: string | null = null;
  private loading = false;
  private trouble: string | null = null;
  private waiting = false;
  /** Pages of rows, and pages of each column of a board. */
  private pages = 1;
  private groupPages = new Map<string | null, number>();
  private mine: { row: TableRow; inView: boolean }[] = [];
  private removed = new Map<string, number>();
  private writes: Write[] = [];
  private sending = false;
  /** Counts what happens, so an answer that was asked for before a change does not take the change away. */
  private clock = 0;
  private round = 0;
  private held = false;
  private hidden = false;
  private stopped = true;
  private missed = false;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private soonTimer: ReturnType<typeof setTimeout> | null = null;
  private againTimer: ReturnType<typeof setTimeout> | null = null;
  private last: TableState | null = null;

  constructor(
    private readonly port: TablePort,
    { first = null, view = null }: { first?: TableLook | null; view?: string | null } = {},
  ) {
    this.view = first?.view ?? view;
    if (first) this.take(first, first.kind === "rows" || first.kind === "board" ? first.rows : null);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly get = (): TableState => (this.last ??= this.read());

  start(): void {
    this.stopped = false;
    // A page that comes back from the memory of the browser shows what it had then.
    if (this.look) void this.ask();
    else {
      void this.load();
      this.poll();
    }
  }
  stop(): void {
    this.stopped = true;
    for (const timer of [this.pollTimer, this.soonTimer, this.againTimer]) if (timer) clearTimeout(timer);
    this.pollTimer = this.soonTimer = this.againTimer = null;
  }
  /** Out of sight nobody has to know at once what others change. */
  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    if (!hidden && !this.stopped) void this.ask();
  }
  /** While somebody writes in a cell the rows stay where they are. */
  hold(on: boolean): void {
    this.held = on;
    if (on || !this.missed) return;
    this.missed = false;
    this.soon();
  }
  get unsent(): boolean {
    return this.writes.some((w) => w.done === null);
  }

  /* ---------- What is shown ---------- */

  show(view: string): void {
    if (view === this.view && !this.trouble) return;
    this.view = view;
    this.from1();
    void this.load();
  }
  find(words: string): void {
    if (words === this.search) return;
    this.search = words;
    this.from1();
    void this.load();
  }
  setMonth(month: string): void {
    this.month = month;
    this.mine = [];
    void this.load();
  }
  /** One page more of the rows, or of one column of a board. */
  more(group?: string | null): Promise<void> {
    if (group === undefined) this.pages += 1;
    else this.groupPages.set(group, (this.groupPages.get(group) ?? 1) + 1);
    return this.load();
  }
  refresh(): Promise<void> {
    return this.load();
  }

  /* ---------- What is changed ---------- */

  /** Changes a row. The answer is null, or the words of the server when it said no. */
  set(row: string, change: RowChange): Promise<string | null> {
    return new Promise((settle) => {
      this.writes.push({ row, change, done: null, settle });
      this.tell();
      void this.send();
    });
  }

  async add(row: {
    title?: string;
    values?: Record<string, CellValue>;
  }): Promise<{ ok: true; row: TableRow; inView: boolean } | { ok: false; message: string }> {
    const answer = await this.port.add(row, this.view);
    if (!answer.ok) return { ok: false, message: answer.message };
    const { row: made, names, inView } = answer.data;
    this.names = joined(this.names, names);
    this.mine = [...this.mine, { row: made, inView }];
    this.clock += 1;
    this.soon();
    this.tell();
    return { ok: true, row: made, inView };
  }

  /** The name of somebody who was just chosen from a list, before the server says it. */
  learn(id: string, name: string): void {
    this.names = joined(this.names, { ...NOBODY, people: { [id]: { state: "ok", name } } });
  }

  /** Takes a row out of sight that was deleted. */
  forget(id: string): void {
    this.removed.set(id, ++this.clock);
    this.mine = this.mine.filter((m) => m.row.id !== id);
    this.soon();
    this.tell();
  }

  async change(change: TableChange): Promise<DocAnswer<TableChanged>> {
    const answer = await this.port.change(change, false);
    if (!answer.ok) return answer;
    const { table, made } = answer.data;
    this.table = table;
    this.clock += 1;
    if (change.do === "add_view" && made) this.show(made);
    else if (!table.views.some((v) => v.id === this.view)) this.show(table.views[0]!.id);
    else void this.load();
    this.tell();
    return answer;
  }
  /** What a change would do, without doing it. */
  trial(change: TableChange): Promise<DocAnswer<TableChanged>> {
    return this.port.change(change, true);
  }

  /* ---------- Inside ---------- */

  private from1(): void {
    this.pages = 1;
    this.groupPages.clear();
    this.mine = [];
  }

  private async load(): Promise<void> {
    const round = ++this.round;
    const asked = this.clock;
    this.missed = false;
    if (this.soonTimer) clearTimeout(this.soonTimer);
    this.soonTimer = null;
    this.loading = this.look === null || this.look.view !== this.view || this.loadingOther;
    this.tell();
    const query = { view: this.view, search: this.search, month: this.month, offset: 0 };
    const answer = await this.port.look(query);
    if (round !== this.round || this.stopped) return;
    if (!answer.ok) return this.failed(answer);
    const first = answer.data;
    let rows: Look["rows"] | null = null;
    if (first.kind === "rows" || first.kind === "board") {
      const rest: Partial<LookQuery>[] = [];
      if (first.kind === "rows")
        for (let n = 1; n < this.pages && n * TABLE_LIMITS.page < first.total; n++)
          rest.push({ offset: n * TABLE_LIMITS.page });
      else
        for (const [group, pages] of this.groupPages)
          for (let n = 1; n < pages; n++) rest.push({ group, offset: n * TABLE_LIMITS.boardPage });
      const others = await Promise.all(rest.map((r) => this.port.look({ ...query, view: first.view, ...r })));
      if (round !== this.round || this.stopped) return;
      rows = first.rows;
      for (const one of others) {
        if (!one.ok) return this.failed(one);
        if (one.data.kind !== first.kind) continue;
        rows = [...rows, ...one.data.rows];
        this.names = joined(this.names, one.data.names);
      }
    }
    this.shownFor = this.wanted;
    this.loading = false;
    this.trouble = null;
    this.take(first, rows, asked);
    this.tell();
  }

  /** The words and the month the rows here were read for. */
  private shownFor = "|";
  private get wanted(): string {
    return `${this.search}|${this.month ?? ""}`;
  }
  private get loadingOther(): boolean {
    return this.shownFor !== this.wanted;
  }

  private failed(answer: DocAnswer<unknown> & { ok: false }): void {
    this.loading = false;
    if (answer.status === 404) this.trouble = "gone";
    // Rows that are there stay there: the next question may be answered again.
    else if (!this.look || this.look.view !== this.view || this.loadingOther) this.trouble = answer.message;
    this.tell();
  }

  private take(look: TableLook, rows: Look["rows"] | null, asked = this.clock): void {
    this.table = look.table;
    if (!look.table.views.some((v) => v.id === this.view)) this.view = look.view;
    const all =
      look.kind === "calendar" ? [...look.rows, ...look.undated] : look.kind === "column_needed" ? [] : rows!;
    if (look.kind !== "column_needed") this.names = joined(this.names, look.names);
    this.look = {
      view: look.view,
      stamp: look.stamp,
      rows: once(all),
      shown:
        look.kind === "rows"
          ? { kind: "rows", total: look.total, sums: look.sums }
          : look.kind === "board"
            ? { kind: "board", groups: look.groups }
            : look.kind === "calendar"
              ? { kind: "calendar", month: look.month, more: look.more, undatedTotal: look.undatedTotal }
              : { kind: "column_needed" },
    };
    this.writes = this.writes.filter((w) => w.done === null || w.done > asked);
    for (const [id, at] of this.removed) if (at <= asked) this.removed.delete(id);
    const whole = look.kind === "rows" && all.length >= look.total;
    this.mine = this.mine
      .filter((m) => !all.some((r) => r.id === m.row.id))
      .map((m) => (whole ? { ...m, inView: false } : m));
  }

  private async send(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    for (let next = this.first(); next; next = this.first()) {
      const answer = await this.port.set(next.row, next.change);
      if (answer.ok) {
        next.done = ++this.clock;
        this.waiting = false;
        this.names = joined(this.names, answer.data.names);
        this.replace(answer.data.row);
        next.settle(null);
      } else if (answer.status === 0 || answer.status === 429 || answer.status >= 500) {
        this.waiting = true;
        this.tell();
        this.againTimer = setTimeout(() => void this.send(), AGAIN);
        break;
      } else {
        const refused = next;
        this.writes = this.writes.filter((w) => w !== refused);
        this.waiting = false;
        refused.settle(answer.message);
        this.missed = true;
      }
      this.tell();
    }
    this.sending = false;
    if (!this.unsent) this.soon();
  }
  private first(): Write | undefined {
    return this.writes.find((w) => w.done === null);
  }
  /** Tries again now what could not be sent. */
  again(): void {
    if (this.againTimer) clearTimeout(this.againTimer);
    this.againTimer = null;
    void this.send();
  }

  private replace(row: TableRow): void {
    if (this.look)
      this.look = {
        ...this.look,
        rows: this.look.rows.map((r) => (r.id === row.id ? { ...r, ...row } : r)),
      };
    this.mine = this.mine.map((m) => (m.row.id === row.id ? { ...m, row } : m));
  }

  /** Reads the rows again in a moment, with their new order and sums. */
  private soon(): void {
    if (this.held) {
      this.missed = true;
      return;
    }
    if (this.stopped || this.soonTimer) return;
    this.soonTimer = setTimeout(() => {
      this.soonTimer = null;
      if (this.held) this.missed = true;
      else if (!this.unsent) void this.load();
    }, 300);
  }

  private poll(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = this.stopped ? null : setTimeout(() => void this.ask(), POLL);
  }
  private async ask(): Promise<void> {
    if (!this.hidden && !this.held && !this.unsent && !this.loading && this.look) {
      const { stamp } = this.look;
      const answer = await this.port.stamp();
      if (this.stopped) return;
      if (answer.ok && answer.data.stamp !== stamp && !this.held) void this.load();
      else if (!answer.ok && answer.status === 404) this.failed(answer);
    }
    this.poll();
  }

  private tell(): void {
    this.last = null;
    for (const listener of this.listeners) listener();
  }

  private read(): TableState {
    const written = <T extends TableRow>(row: T): T =>
      this.writes.reduce((r, w) => (w.row === row.id ? rowWith(r, w.change) : r), row);
    const there = (row: TableRow) => !this.removed.has(row.id);
    const rows = [...(this.look?.rows ?? []), ...this.mine.map((m) => m.row)].filter(there).map(written);
    return {
      table: this.table,
      view: this.view,
      shownView: this.look?.view ?? null,
      shown: this.look?.shown ?? null,
      rows,
      apart: new Set(this.mine.filter((m) => !m.inView).map((m) => m.row.id)),
      names: this.names,
      search: this.search,
      loading: this.loading,
      trouble: this.trouble,
      waiting: this.waiting,
    };
  }
}
