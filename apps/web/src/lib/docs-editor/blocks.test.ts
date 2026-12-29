import { docSchema, type DocBlock } from "@studio/core/docs/schema";
import type { Node as DocNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import {
  addLineBelow,
  changeDepth,
  currentUnit,
  depthMoves,
  dropPlace,
  duplicateUnit,
  insertNode,
  isBlank,
  kindOf,
  moveUnitTo,
  removeUnit,
  shiftUnit,
  TEXT_KINDS,
  turnInto,
  unitAt,
  type TextKind,
  type Unit,
} from "./blocks";

/* A doc is written as lines with two spaces for each step inside: "- a" is a bullet, "> a" a toggle, "! a" a note. */

const SIGNS: [sign: string, list: string | null, type: string][] = [
  ["[ ] ", "taskList", "taskItem"],
  ["- ", "bulletList", "listItem"],
  ["1. ", "orderedList", "listItem"],
  ["> ", null, "toggle"],
  ["! ", null, "note"],
  ["| ", null, "blockquote"],
  ["## ", null, "heading"],
  ["### ", null, "heading"],
  ["---", null, "horizontalRule"],
];

type Line = { depth: number; text: string; inside: Line[] };

function read(source: string): Line[] {
  const top: Line[] = [];
  const open: Line[] = [];
  for (const raw of source.split("\n").filter((l) => l.trim())) {
    const depth = (raw.length - raw.trimStart().length) / 2;
    const line: Line = { depth, text: raw.trim(), inside: [] };
    open.length = depth;
    (depth === 0 ? top : open[depth - 1]!.inside).push(line);
    open.push(line);
  }
  return top;
}

const words = (text: string): DocBlock[] => (text && text !== "_" ? [{ type: "text", text }] : []);

function blocks(lines: Line[]): DocBlock[] {
  const out: DocBlock[] = [];
  for (const { text, inside } of lines) {
    const found = SIGNS.find(([sign]) => text.startsWith(sign));
    const own = found ? text.slice(found[0].length) : text;
    const attrs = { id: idOf(own) };
    const line = { type: "paragraph", content: words(own) };
    if (!found) out.push({ ...line, attrs });
    else if (found[1]) {
      const item = { type: found[2], attrs, content: [line, ...blocks(inside)] };
      const last = out[out.length - 1];
      if (last?.type === found[1]) last.content!.push(item);
      else out.push({ type: found[1], content: [item] });
    } else if (found[2] === "toggle") {
      const body = inside.length > 0 ? blocks(inside) : [{ type: "paragraph" }];
      out.push({ type: "toggle", attrs, content: [{ type: "toggleTitle", content: words(own) }, ...body] });
    } else if (found[2] === "heading")
      out.push({ type: "heading", attrs: { ...attrs, level: found[0].length - 1 }, content: words(own) });
    else if (found[2] === "horizontalRule") out.push({ type: "horizontalRule" });
    else out.push({ type: found[2], attrs, content: [line, ...blocks(inside)] });
  }
  return out;
}
const idOf = (own: string) => (/^[a-z]$/.test(own) ? own.repeat(8) : null);

const make = (source: string): DocNode =>
  docSchema().nodeFromJSON({ type: "doc", content: blocks(read(source)) });

function show(doc: DocNode): string {
  const out: string[] = [];
  const line = (node: DocNode, depth: number, sign: string) => {
    const [first] = node.isTextblock ? [node] : node.children;
    out.push(`${"  ".repeat(depth)}${sign}${first!.textContent || "_"}`);
    if (!node.isTextblock) node.children.slice(1).forEach((child) => visit(child, depth + 1));
  };
  const visit = (node: DocNode, depth: number) => {
    const sign = SIGNS.find(([, list, type]) => (list ?? type) === node.type.name)?.[0] ?? "";
    if (/List$/.test(node.type.name)) node.forEach((item) => line(item, depth, sign));
    else if (node.type.name === "heading") line(node, depth, node.attrs.level === 3 ? "### " : "## ");
    else if (node.isLeaf) out.push(`${"  ".repeat(depth)}${sign}`);
    else line(node, depth, sign);
  };
  doc.forEach((node) => visit(node, 0));
  return out.join("\n");
}
const tidy = (source: string) => {
  const lines = source.split("\n").filter((l) => l.trim());
  const cut = Math.min(...lines.map((l) => l.length - l.trimStart().length));
  return lines.map((l) => l.slice(cut)).join("\n");
};

/** The caret stands in the line with this text. */
function at(source: string, text: string): EditorState {
  const doc = make(tidy(source));
  let pos = -1;
  doc.descendants((node, p) => {
    if (node.isTextblock && (node.textContent || "_") === text && pos < 0) pos = p + 1;
  });
  expect(pos).toBeGreaterThan(0);
  const selection = TextSelection.create(doc, pos + (text === "_" ? 0 : 1));
  return EditorState.create({ doc, selection });
}
function after(source: string, text: string, change: (tr: Transaction, unit: Unit) => unknown) {
  const state = at(source, text);
  const tr = state.tr;
  change(tr, currentUnit(state)!);
  tr.doc.check();
  return tr;
}
const same = (tr: Transaction, source: string) => expect(show(tr.doc)).toBe(tidy(source));

describe("the block around a place", () => {
  it("is the line of a list, and the toggle or the note for its first line", () => {
    for (const [source, text, type] of [
      ["- a\n  - b", "b", "listItem"],
      ["- a\n  - b", "a", "listItem"],
      ["> a\n  b", "a", "toggle"],
      ["> a\n  b", "b", "paragraph"],
      ["! a\n  b", "a", "note"],
      ["! a\n  b", "b", "paragraph"],
      ["| a\n  b", "b", "blockquote"],
    ] as const)
      expect(currentUnit(at(source, text))!.node.type.name).toBe(type);
  });

  it("knows an empty line", () => {
    const empty = (source: string) => {
      const state = at(source, "_");
      return isBlank(state.doc, currentUnit(state)!);
    };
    expect(empty("_")).toBe(true);
    expect(empty("- _")).toBe(false);
  });
});

describe("turning a block into another", () => {
  it("keeps the words and the number, for every pair of kinds", () => {
    const start: Record<TextKind, string> = {
      text: "a",
      heading: "## a",
      subheading: "### a",
      todo: "[ ] a",
      bullet: "- a",
      number: "1. a",
      toggle: "> a",
      quote: "| a",
      note: "! a",
    };
    for (const from of TEXT_KINDS)
      for (const to of TEXT_KINDS) {
        const tr = after(start[from], "a", (t, unit) => {
          const pos = turnInto(t, unit, to);
          const now = unitAt(t.doc, pos)!;
          expect(kindOf(t.doc, now), `${from} to ${to}`).toBe(to);
          expect(now.node.attrs.id, `${from} to ${to}`).toBe("aaaaaaaa");
        });
        expect(show(tr.doc), `${from} to ${to}`).toBe(to === "toggle" ? "> a\n  _" : start[to]);
        expect(tr.selection.$head.parent.textContent).toBe("a");
      }
  });

  it("parts a list, and the numbers go on", () => {
    const tr = after("1. a\n1. b\n1. c", "b", (t, unit) => turnInto(t, unit, "text"));
    same(tr, "1. a\nb\n1. c");
    expect(tr.doc.lastChild!.attrs.start).toBe(3);
  });

  it("joins the lists around it", () => {
    const tr = after("- a\nb\n- c", "b", (t, unit) => turnInto(t, unit, "bullet"));
    same(tr, "- a\n- b\n- c");
    expect(tr.doc.childCount).toBe(1);
  });

  it("keeps what is inside a line in a kind that can hold it", () => {
    same(
      after("- a\n  - b\n- c", "a", (t, u) => turnInto(t, u, "toggle")),
      "> a\n  - b\n- c",
    );
    same(
      after("> a\n  b\n  c", "a", (t, u) => turnInto(t, u, "todo")),
      "[ ] a\n  b\n  c",
    );
    same(
      after("> a\n  b\n  c", "a", (t, u) => turnInto(t, u, "text")),
      "a\nb\nc",
    );
    const text = after("- a\n  - b\n- c", "a", (t, u) => turnInto(t, u, "text"));
    same(text, "a\n- b\n- c");
    expect(text.doc.childCount).toBe(2);
  });

  it("leaves the frame of a note that begins with a list", () => {
    const doc = docSchema().nodeFromJSON({
      type: "doc",
      content: [{ type: "note", content: blocks(read("- a\n- b")) }],
    });
    const tr = EditorState.create({ doc }).tr;
    turnInto(tr, unitAt(doc, 0)!, "heading");
    same(tr, "- a\n- b");
  });
});

describe("moving a block", () => {
  const up = (source: string, text: string) => after(source, text, (t, u) => shiftUnit(t, u, -1));
  const down = (source: string, text: string) => after(source, text, (t, u) => shiftUnit(t, u, 1));

  it("changes places with its neighbour, and the caret goes with it", () => {
    const tr = down("a\nb\nc", "a");
    same(tr, "b\na\nc");
    expect(tr.selection.$head.parent.textContent).toBe("a");
    same(up("a\nb\nc", "c"), "a\nc\nb");
    same(up("- a\n- b\n  - c", "b"), "- b\n  - c\n- a");
  });

  it("passes a toggle or a list as a whole", () => {
    same(down("a\n> b\n  c\nd", "a"), "> b\n  c\na\nd");
    same(down("a\n- b\n- c\nd", "a"), "- b\n- c\na\nd");
  });

  it("leaves a list at its edge and joins the next one", () => {
    same(down("- a\n- b\nc\nd", "b"), "- a\nc\n- b\nd");
    const joined = up("- a\nb\n- c\n- d", "c");
    same(joined, "- a\n- c\nb\n- d");
    expect(joined.doc.childCount).toBe(3);
  });

  it("leaves a toggle at its edge", () => {
    same(up("a\n> b\n  c\n  d", "c"), "a\nc\n> b\n  d");
    same(down("> b\n  c\n  d\na", "d"), "> b\n  c\nd\na");
    same(down("> b\n  c\na", "c"), "> b\n  _\nc\na");
  });

  it("stays at the edge of the doc", () => {
    const state = at("a\nb", "a");
    const tr = state.tr;
    expect(shiftUnit(tr, currentUnit(state)!, -1)).toBe(false);
    expect(tr.steps).toHaveLength(0);
  });

  it("goes into the line or the toggle before it, and out again", () => {
    const into = (source: string, text: string) => after(source, text, (t, u) => changeDepth(t, u, 1));
    const out = (source: string, text: string) => after(source, text, (t, u) => changeDepth(t, u, -1));
    same(into("- a\n- b", "b"), "- a\n  - b");
    same(into("- a\n  - b\n- c", "c"), "- a\n  - b\n  - c");
    same(out("- a\n  - b\n  - c", "b"), "- a\n- b\n  - c");
    same(out("- a\n  - b\n    - d\n  - c", "b"), "- a\n- b\n  - d\n  - c");
    same(out("- a\n  [ ] b\n- c", "b"), "- a\n- b\n- c");
    same(into("> a\n  b\nc", "c"), "> a\n  b\n  c");
    same(into("> a\nc", "c"), "> a\n  c");
    same(out("> a\n  b\n  c", "c"), "> a\n  b\nc");
  });

  it("says where it can go", () => {
    const moves = (source: string, text: string) => {
      const state = at(source, text);
      return depthMoves(state.doc, currentUnit(state)!);
    };
    expect(moves("- a\n- b", "a")).toEqual({ inside: false, out: false });
    expect(moves("- a\n- b", "b")).toEqual({ inside: true, out: false });
    expect(moves("- a\n  - b", "b")).toEqual({ inside: false, out: true });
    expect(moves("a\nb", "b")).toEqual({ inside: false, out: false });
  });

  it("goes where it is dropped", () => {
    const drop = (source: string, text: string, over: string, below: boolean, closed = false) =>
      after(source, text, (t, unit) => {
        moveUnitTo(t, unit, dropPlace(currentUnit(at(source, over))!, below, closed));
      });
    same(drop("a\nb\nc", "a", "c", true), "b\nc\na");
    same(drop("a\nb\nc", "c", "a", false), "c\na\nb");
    same(drop("a\n- b\n- c", "a", "b", true), "- b\n- a\n- c");
    same(drop("## a\n1. b\n1. c", "a", "b", true), "1. b\n## a\n1. c");
    same(drop("a\n> b\n  c", "a", "b", true), "> b\n  a\n  c");
    same(drop("a\n> b\n  c", "a", "b", true, true), "> b\n  c\na");
    same(drop("- a\n- b\n  - c", "a", "b", true), "- b\n  - a\n  - c");
    same(drop("- a\nb\n[ ] c", "a", "c", true), "b\n[ ] c\n[ ] a");
    // Not into itself.
    same(drop("> a\n  b\nc", "a", "b", true), "> a\n  b\nc");
  });
});

describe("copying, deleting and adding", () => {
  it("copies a block with what is inside, without its numbers", () => {
    const tr = after("- a\n  - b\n- c", "a", (t, u) => duplicateUnit(t, u));
    same(tr, "- a\n  - b\n- a\n  - b\n- c");
    const ids: unknown[] = [];
    tr.doc.descendants((n) => void (n.type.name === "listItem" && ids.push(n.attrs.id)));
    expect(ids).toEqual(["aaaaaaaa", "bbbbbbbb", null, null, "cccccccc"]);
  });

  it("deletes a block, and what is inside moves out one step and stays", () => {
    const gone = (source: string, text: string) => after(source, text, (t, u) => removeUnit(t, u));
    same(gone("a\nb", "a"), "b");
    same(gone("a", "a"), "_");
    same(gone("- a\n  - b\n    - d\n- c", "a"), "- b\n  - d\n- c");
    same(gone("- a\n  [ ] b\n- c", "a"), "[ ] b\n- c");
    same(gone("> a\n  b\n  c\nd", "a"), "b\nc\nd");
    same(gone("> a\nd", "a"), "d");
    same(gone("! a\n  b", "a"), "b");
    same(gone("- a\nb", "a"), "b");
    same(gone("> a\n  b", "b"), "> a\n  _");
  });

  it("adds a line below, of the same kind in a list", () => {
    same(
      after("- a\n- b", "a", (t, u) => addLineBelow(t, u)),
      "- a\n- _\n- b",
    );
    const tr = after("## a\nb", "a", (t, u) => addLineBelow(t, u));
    same(tr, "## a\n_\nb");
    expect(tr.selection.$head.parent.content.size).toBe(0);
  });

  it("puts a block without lines in the place of an empty line", () => {
    const rule = docSchema().nodes.horizontalRule!.create();
    const add = (source: string, text: string) => after(source, text, (t, u) => insertNode(t, u, rule));
    same(add("a\n_\nb", "_"), "a\n---\nb");
    same(add("a", "a"), "a\n---\n_");
    same(add("- a\n- _\n- b", "_"), "- a\n---\n- b");
    same(add("- a\n- b", "a"), "- a\n---\n- b");
  });
});

describe("any doc, any change", () => {
  /** The same numbers every time, so a failure can be repeated. */
  const numbers = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it("keeps every word and every rule of the schema", () => {
    for (let round = 0; round < 1500; round++) {
      const next = numbers(round + 1);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
      const lines: string[] = [];
      let depth = 0;
      let holds = false;
      for (let i = 0; i < 2 + Math.floor(next() * 8); i++) {
        depth = Math.min(Math.floor(next() * 4), depth + (holds ? 1 : 0));
        const sign = pick(["", "- ", "1. ", "[ ] ", "> ", "! ", "## ", "| "]);
        holds = sign !== "" && sign !== "## ";
        lines.push(`${"  ".repeat(depth)}${sign}${"abcdefghij"[i]}`);
      }
      const source = lines.join("\n");
      let doc = make(source);
      for (let step = 0; step < 4; step++) {
        const units: number[] = [];
        doc.descendants((_, pos) => void (unitAt(doc, pos) && units.push(pos)));
        const unit = unitAt(doc, pick(units))!;
        const state = EditorState.create({ doc, selection: NodeSelection.create(doc, unit.pos) });
        const tr = state.tr;
        const kind = pick(TEXT_KINDS);
        const target = unitAt(doc, pick(units))!;
        const before = [...doc.textContent].sort().join("");
        const what = pick(["turn", "up", "down", "in", "out", "drop", "remove"]);
        const says = `round ${round}, ${what} ${unit.node.type.name} "${unit.node.firstChild?.textContent}" ${kind}\n${show(doc)}`;
        const own = unit.node.isTextblock ? unit.node.textContent : (unit.node.firstChild?.textContent ?? "");
        try {
          if (what === "turn") turnInto(tr, unit, kind);
          else if (what === "up" || what === "down") shiftUnit(tr, unit, what === "up" ? -1 : 1);
          else if (what === "in" || what === "out") changeDepth(tr, unit, what === "in" ? 1 : -1);
          else if (what === "drop") moveUnitTo(tr, unit, dropPlace(target, next() < 0.5));
          else removeUnit(tr, unit);
          tr.doc.check();
        } catch (error) {
          throw new Error(says, { cause: error });
        }
        const now = [...tr.doc.textContent].sort().join("");
        if (what !== "remove") expect(now, says).toBe(before);
        else expect(before.length - now.length, says).toBeGreaterThanOrEqual(own.length);
        doc = tr.doc;
      }
    }
  });
});
