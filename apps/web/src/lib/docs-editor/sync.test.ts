import { docSchema } from "@studio/core/docs/schema";
import type { Node as DocNode } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { canSplit, Step } from "@tiptap/pm/transform";
import { collab } from "prosemirror-collab";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shiftUnit, TEXT_KINDS, turnInto, unitAt } from "./blocks";
import {
  DocSync,
  placeHere,
  type Kept,
  type News,
  type Reply,
  type SaveState,
  type SentStep,
  type SyncPort,
} from "./sync";

const paragraph = (text: string) => ({
  type: "paragraph",
  content: text ? [{ type: "text", text }] : [],
});
const textDoc = (...lines: string[]) =>
  docSchema().nodeFromJSON({ type: "doc", content: lines.map(paragraph) });

/** What the server does with steps, in memory. */
class Server {
  steps: SentStep[] = [];
  readers = new Map<string, { anchor: number | null; head: number | null }>();
  over: "too_far" | "locked" | "gone" | null = null;
  refusal: string | null = null;
  constructor(public doc: DocNode) {}

  send(what: { version: number; steps: unknown[]; client: string }): Reply<{ version: number }> {
    if (this.over) return { kind: "over", reason: this.over };
    if (this.refusal) return { kind: "refused", message: this.refusal };
    if (what.version < this.steps.length) return { kind: "behind", steps: this.steps.slice(what.version) };
    let { doc } = this;
    for (const json of what.steps) {
      const result = Step.fromJSON(docSchema(), json).apply(doc);
      if (!result.doc) throw new Error("A step that does not fit was sent");
      doc = result.doc;
    }
    doc.check();
    this.doc = doc;
    this.steps.push(...what.steps.map((step) => ({ step, client: what.client })));
    return { kind: "ok", data: { version: this.steps.length } };
  }

  news(ask: Parameters<SyncPort["news"]>[0]): Reply<News> {
    if (this.over) return { kind: "over", reason: this.over };
    this.readers.set(ask.client, { anchor: ask.anchor, head: ask.head });
    const others = [...this.readers]
      .filter(([client]) => client !== ask.client)
      .map(([client, at]) => ({ client, memberId: client, name: client, ...at }));
    const steps = this.steps.slice(ask.since);
    return {
      kind: "ok",
      data: { version: this.steps.length, steps, others, title: "", lockedBy: null, privateToMe: false },
    };
  }
}

type Line = { delay: () => number; lost: () => boolean };
const goodLine: Line = { delay: () => 40, lost: () => false };

/** An open page: an editor without a screen, and the line to the server. */
class Page {
  state: EditorState;
  sync: DocSync;
  saved: SaveState[] = [];
  kept: Kept | null = null;
  over: string | null = null;
  news: News | null = null;
  requests = 0;

  constructor(server: Server, client: string, line: Line = goodLine, start?: Kept) {
    const base = start ? docSchema().nodeFromJSON(start.base) : server.doc;
    this.state = EditorState.create({
      doc: base,
      plugins: [collab({ version: start?.version ?? server.steps.length, clientID: client })],
    });
    if (start) {
      const { tr } = this.state;
      for (const step of start.steps) tr.step(Step.fromJSON(docSchema(), step));
      this.state = this.state.apply(tr);
    }
    const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const over = async <T>(ask: () => Reply<T>): Promise<Reply<T>> => {
      this.requests += 1;
      await later(line.delay());
      if (line.lost()) return { kind: "later" };
      // As over a real line: what goes and what comes are written down.
      const reply = JSON.parse(JSON.stringify(ask())) as Reply<T>;
      await later(line.delay());
      return line.lost() ? { kind: "later" } : reply;
    };
    this.sync = new DocSync(
      this,
      { send: (what) => over(() => server.send(what)), news: (ask) => over(() => server.news(ask)) },
      client,
      {
        onSave: (s) => void this.saved.push(s),
        onNews: (n) => void (this.news = n),
        onOver: (reason) => void (this.over = reason),
        onKeep: (k) => void (this.kept = k && (JSON.parse(JSON.stringify(k)) as Kept)),
      },
      base,
    );
    this.sync.start();
  }

  dispatch(tr: Transaction): void {
    this.state = this.state.apply(tr);
    if (tr.docChanged) this.sync.changed();
  }
  /** Types at the end of a line. */
  type(line: number, text: string): void {
    let at = 0;
    let seen = 0;
    this.state.doc.forEach((node, pos) => {
      if (seen++ === line) at = pos + 1 + node.content.size;
    });
    this.dispatch(this.state.tr.insertText(text, at));
  }
  get lines(): string[] {
    return this.state.doc.children.map((node) => node.textContent);
  }
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("one page", () => {
  it("saves while somebody writes, and says so", async () => {
    const server = new Server(textDoc("a"));
    const page = new Page(server, "page0001");
    page.type(0, "b");
    expect(page.saved.at(-1)).toEqual({ is: "saving" });
    await wait(2_000);
    expect(server.doc.textContent).toBe("ab");
    expect(page.saved.at(-1)).toEqual({ is: "saved" });
    expect(page.sync.unsaved).toBe(false);
  });

  it("asks rarely when it is alone, and not at all in the background", async () => {
    const server = new Server(textDoc("a"));
    const page = new Page(server, "page0001");
    await wait(60_000);
    expect(page.requests).toBeLessThanOrEqual(5);
    page.sync.setHidden(true);
    await wait(20_000);
    const before = page.requests;
    await wait(300_000);
    expect(page.requests).toBe(before);
    page.sync.setHidden(false);
    await wait(100);
    expect(page.requests).toBe(before + 1);
  });

  it("says when there is no connection, keeps the text, and saves it when the connection is back", async () => {
    const server = new Server(textDoc("a"));
    let off = true;
    const page = new Page(server, "page0001", { delay: () => 40, lost: () => off });
    page.type(0, "b");
    await wait(3_000);
    expect(page.saved.at(-1)).toEqual({ is: "waiting" });
    page.type(0, "c");
    expect(page.saved.at(-1)).toEqual({ is: "waiting" });
    expect(page.kept?.steps).toHaveLength(2);
    off = false;
    page.sync.now();
    await wait(1_000);
    expect(server.doc.textContent).toBe("abc");
    expect(page.kept).toBeNull();
    expect(page.saved.at(-1)).toEqual({ is: "saved" });
  });

  it("saves what is written while the first try after a failed one is on its way", async () => {
    const server = new Server(textDoc("a"));
    let off = true;
    const page = new Page(server, "page0001", { delay: () => 400, lost: () => off });
    page.type(0, "b");
    await wait(1_500 + 400);
    expect(page.saved.at(-1)).toEqual({ is: "waiting" });
    off = false;
    // Until the next try is on its way: this letter is not part of it.
    const { requests } = page;
    while (page.requests < requests + 2) await wait(50);
    page.type(0, "c");
    await wait(850);
    expect(server.doc.textContent).toBe("ab");
    expect(page.saved.at(-1)).toEqual({ is: "saving" });
    await wait(3_000);
    expect(server.doc.textContent).toBe("abc");
    expect(page.saved.at(-1)).toEqual({ is: "saved" });
  });

  it("still saves what is written after a question for news had no answer", async () => {
    const server = new Server(textDoc("a"));
    let off = true;
    const page = new Page(server, "page0001", { delay: () => 40, lost: () => off });
    await wait(1_000);
    off = false;
    page.type(0, "b");
    await wait(2_000);
    expect(server.doc.textContent).toBe("ab");
  });

  it("goes on with a text that was kept, also when only the answer was lost", async () => {
    const server = new Server(textDoc("a", "z"));
    let answers = true;
    let asked = 0;
    // The request arrives and its answer does not.
    const page = new Page(server, "page0001", { delay: () => 40, lost: () => !answers && asked++ % 2 === 1 });
    await wait(500);
    answers = false;
    page.type(0, "b");
    await wait(2_000);
    expect(server.doc.textContent).toBe("abz");
    page.type(0, "c");
    const { kept } = page;
    page.sync.stop();
    const other = new Page(server, "page0002");
    other.type(1, "y");
    await wait(2_000);
    const again = new Page(server, "page0001", goodLine, kept!);
    expect(again.lines).toEqual(["abc", "z"]);
    await wait(3_000);
    expect(server.doc.children.map((n) => n.textContent)).toEqual(["abc", "zy"]);
    expect(again.lines).toEqual(["abc", "zy"]);
  });

  it("sends everything at once when the page is left", async () => {
    const server = new Server(textDoc("a"));
    const page = new Page(server, "page0001");
    await wait(500);
    page.type(0, "b");
    const done = page.sync.flush();
    await wait(100);
    expect(await done).toBe(true);
    expect(server.doc.textContent).toBe("ab");
  });

  it("says why when the server refuses, and tries again with the next change", async () => {
    const server = new Server(textDoc("a"));
    server.refusal = "This doc is too large.";
    const page = new Page(server, "page0001");
    page.type(0, "b");
    await wait(2_000);
    expect(page.saved.at(-1)).toEqual({ is: "refused", message: "This doc is too large." });
    expect(page.kept).not.toBeNull();
    server.refusal = null;
    page.type(0, "c");
    await wait(2_000);
    expect(server.doc.textContent).toBe("abc");
  });

  it("stops when the steps cannot be joined any more, with the own text still there", async () => {
    const server = new Server(textDoc("a"));
    const page = new Page(server, "page0001");
    server.over = "too_far";
    page.type(0, "b");
    await wait(2_000);
    expect(page.over).toBe("too_far");
    expect(page.state.doc.textContent).toBe("ab");
    const before = page.requests;
    await wait(60_000);
    expect(page.requests).toBe(before);
  });
});

describe("several pages", () => {
  it("shows a change to the others within three seconds", async () => {
    const server = new Server(textDoc("a", "b"));
    const one = new Page(server, "page0001");
    const two = new Page(server, "page0002");
    await wait(16_000);
    for (let round = 0; round < 10; round++) {
      one.type(0, String(round));
      await wait(3_000);
      expect(two.lines[0]).toBe(one.lines[0]);
      await wait(137);
    }
  });

  it("does not move the caret of somebody who writes in another line, nor in the same one", async () => {
    const server = new Server(textDoc("abcd", "wxyz"));
    const one = new Page(server, "page0001");
    const two = new Page(server, "page0002");
    await wait(500);
    // In the second line after "wx", and in the first line after "ab".
    two.dispatch(two.state.tr.setSelection(TextSelection.create(two.state.doc, 9)));
    one.type(0, "!");
    await wait(20_000);
    expect(two.lines).toEqual(["abcd!", "wxyz"]);
    expect(two.state.selection.$head.parentOffset).toBe(2);
    expect(two.state.selection.$head.parent.textContent).toBe("wxyz");
    two.dispatch(two.state.tr.setSelection(TextSelection.create(two.state.doc, 3)));
    one.dispatch(one.state.tr.insertText("--", 3));
    await wait(3_000);
    expect(two.state.selection.$head.parentOffset).toBe(2);
  });

  it("knows where the others stand, also while letters are on their way", async () => {
    const server = new Server(textDoc("abcd", "wxyz"));
    const one = new Page(server, "page0001");
    const two = new Page(server, "page0002");
    await wait(16_000);
    two.dispatch(two.state.tr.setSelection(TextSelection.create(two.state.doc, 9)));
    await wait(5_000);
    one.dispatch(one.state.tr.insertText("12", 1));
    const place = placeHere(one.state, one.news!.others[0]!.head!);
    expect(one.state.doc.resolve(place).parentOffset).toBe(2);
    expect(one.state.doc.resolve(place).parent.textContent).toBe("wxyz");
  });

  /** The same numbers every time, so a failure can be repeated. */
  const numbers = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it("ends with one text for three writers, whatever the line does, and loses no word", async () => {
    for (let round = 1; round <= 60; round++) {
      const next = numbers(round);
      vi.spyOn(Math, "random").mockImplementation(numbers(round + 1_000));
      const server = new Server(textDoc("one", "two", "three"));
      let bad = true;
      const line: Line = { delay: () => 10 + next() * 1_500, lost: () => bad && next() < 0.2 };
      const pages = [1, 2, 3].map((n) => new Page(server, `page000${n}`, line));
      // Every second round only writes, so every word has to be there at the end.
      const onlyWords = round % 2 === 0;
      const written: string[] = [];
      for (let i = 0; i < 40; i++) {
        const page = pages[Math.floor(next() * 3)]!;
        const { state } = page;
        const units: number[] = [];
        state.doc.descendants((_, pos) => void (unitAt(state.doc, pos) && units.push(pos)));
        const unit = unitAt(state.doc, units[Math.floor(next() * units.length)]!)!;
        const what = next();
        const { tr } = state;
        if (onlyWords || what < 0.6) {
          const lines: number[] = [];
          state.doc.descendants((n, pos) => void (n.isTextblock && lines.push(pos + 1 + n.content.size)));
          const word = ` ${"xyz"[pages.indexOf(page)]}${i}.`;
          written.push(word.trim());
          const at = lines[Math.floor(next() * lines.length)]!;
          // Between words, never inside one that somebody wrote.
          if (next() < 0.2 && canSplit(tr.doc, at)) tr.split(at);
          tr.insertText(word, at);
        } else if (what < 0.75) turnInto(tr, unit, TEXT_KINDS[Math.floor(next() * TEXT_KINDS.length)]!);
        else if (what < 0.9) shiftUnit(tr, unit, next() < 0.5 ? 1 : -1);
        else tr.delete(unit.pos, unit.pos + unit.node.nodeSize);
        page.dispatch(tr);
        await wait(next() * 900);
      }
      bad = false;
      await wait(120_000);
      for (const page of pages) {
        expect(page.over, `round ${round}`).toBeNull();
        expect(page.sync.unsaved, `round ${round}`).toBe(false);
        expect(page.state.doc.toJSON(), `round ${round}`).toEqual(server.doc.toJSON());
        page.sync.stop();
      }
      if (onlyWords)
        for (const word of written) expect(server.doc.textContent, `round ${round}`).toContain(word);
    }
  });
});
