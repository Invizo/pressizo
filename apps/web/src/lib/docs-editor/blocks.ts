import { isUnit } from "@studio/core/docs/schema";
import { Fragment, NodeRange, Slice, type Node as DocNode, type ResolvedPos } from "@tiptap/pm/model";
import {
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { canJoin, liftTarget, ReplaceAroundStep } from "@tiptap/pm/transform";

/**
 * What the handle, the "/" list, the keys and the bar on a phone do with a block. Text keeps its steps: a line is
 * wrapped and unwrapped around its words and never written again, so what somebody else types in it meanwhile stays.
 */

export const TEXT_KINDS = [
  "text",
  "heading",
  "subheading",
  "todo",
  "bullet",
  "number",
  "toggle",
  "quote",
  "note",
] as const;
export type TextKind = (typeof TEXT_KINDS)[number];

/** A block: a line of a list with what is inside it, a toggle, a paragraph and so on. */
export type Unit = { pos: number; node: DocNode };
const endOf = (unit: Unit) => unit.pos + unit.node.nodeSize;

const LIST_OF: Partial<Record<TextKind, [list: string, item: string]>> = {
  todo: ["taskList", "taskItem"],
  bullet: ["bulletList", "listItem"],
  number: ["orderedList", "listItem"],
};
const isList = (node: DocNode) => /List$/.test(node.type.name) && node.type.name !== "ideaList";
const isItem = (node: DocNode) => node.type.name === "listItem" || node.type.name === "taskItem";
/** Holds other blocks after a first line of its own. */
const isBox = (node: DocNode) => node.type.name === "toggle" || node.type.name === "note";

/** The block around a place. The first line of a note stands for the note, as the title of a toggle does. */
export function unitAround($pos: ResolvedPos): Unit | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    const parent = $pos.node(depth - 1);
    if (!isUnit(node, parent)) continue;
    if (parent.type.name === "note" && $pos.index(depth - 1) === 0)
      return { pos: $pos.before(depth - 1), node: parent };
    return { pos: $pos.before(depth), node };
  }
  return null;
}

export function unitAt(doc: DocNode, pos: number): Unit | null {
  const node = pos >= 0 && pos < doc.content.size ? doc.nodeAt(pos) : null;
  if (!node) return null;
  return isUnit(node, doc.resolve(pos).parent) ? { pos, node } : null;
}

export function currentUnit(state: EditorState): Unit | null {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.isBlock) {
    const found = unitAt(state.doc, selection.from);
    if (found) return found;
  }
  return unitAround(selection.$head);
}

export function kindOf(doc: DocNode, unit: Unit): TextKind | null {
  const parent = doc.resolve(unit.pos).parent;
  switch (unit.node.type.name) {
    case "paragraph":
      return "text";
    case "heading":
      return unit.node.attrs.level === 3 ? "subheading" : "heading";
    case "taskItem":
      return "todo";
    case "listItem":
      return parent.type.name === "orderedList" ? "number" : "bullet";
    case "toggle":
      return "toggle";
    case "blockquote":
      return "quote";
    case "note":
      return "note";
    default:
      return null;
  }
}

/** The line with the block's own words. */
const lineOf = (unit: Unit): Unit | null =>
  unit.node.isTextblock
    ? unit
    : unit.node.firstChild?.isTextblock
      ? { pos: unit.pos + 1, node: unit.node.firstChild }
      : null;

export const isBlank = (doc: DocNode, unit: Unit): boolean =>
  kindOf(doc, unit) === "text" && unit.node.content.size === 0;

/* ---------- Unwrapping and wrapping ---------- */

/** Takes a line out of its list, which goes on after it. Its own lines stay behind it, one step further out. */
function liftItem(tr: Transaction, pos: number): void {
  const $start = tr.doc.resolve(pos);
  const list = $start.parent;
  const item = $start.nodeAfter!;
  const index = $start.index();
  const first = index === 0;
  const last = index === list.childCount - 1;
  const end = pos + item.nodeSize;
  const empty = (start?: number) =>
    Fragment.from(list.type.create(start === undefined ? list.attrs : { ...list.attrs, start }));
  const goesOn =
    list.type.name === "orderedList"
      ? empty((list.attrs.start as number) + index + (first ? 0 : 1))
      : empty();
  const around = (first ? Fragment.empty : empty()).append(last ? Fragment.empty : goesOn);
  tr.step(
    new ReplaceAroundStep(
      pos - (first ? 1 : 0),
      end + (last ? 1 : 0),
      pos + 1,
      end - 1,
      new Slice(around, first ? 0 : 1, last ? 0 : 1),
      first ? 0 : 1,
    ),
  );
}

/** Lifts what stands between two places out of the box around it. */
function liftOut(tr: Transaction, from: number, to: number): void {
  const range = tr.doc
    .resolve(from)
    .blockRange(tr.doc.resolve(to), (node) => isBox(node) || node.type.name === "blockquote");
  const target = range && liftTarget(range);
  if (range && target !== null && target !== undefined) tr.lift(range, target);
}

const isEmptyLine = (node: DocNode) => node.type.name === "paragraph" && node.content.size === 0;
/** A new toggle has one empty line in it, which is a place to write and not something somebody wrote. */
const isEmptyToggle = (node: DocNode) =>
  node.type.name === "toggle" && node.childCount === 2 && isEmptyLine(node.child(1));

/** Moves the blocks right after a box, up to `end`, into it. `empty` is the size of the empty line they replace. */
function pullInto(tr: Transaction, start: number, end: number, box: DocNode, empty: number): void {
  tr.step(
    new ReplaceAroundStep(
      start - 1 - empty,
      end,
      start,
      end,
      new Slice(Fragment.from(box.type.create()), 1, 0),
      0,
    ),
  );
}

/** Makes a block a plain line, with what was inside it as blocks after it. Returns how many those are. */
function unwrap(tr: Transaction, pos: number): { pos: number; inside: number } {
  const unit = { pos, node: tr.doc.nodeAt(pos)! };
  const { schema } = tr.doc.type;
  const paragraph = schema.nodes.paragraph!;
  const inside = Math.max(unit.node.childCount - 1, 0);
  const { id } = unit.node.attrs;
  switch (unit.node.type.name) {
    case "heading":
      tr.setNodeMarkup(pos, paragraph, { id });
      return { pos, inside: 0 };
    case "listItem":
    case "taskItem": {
      const first = tr.doc.resolve(pos).index() === 0;
      liftItem(tr, pos);
      const at = first ? pos - 1 : pos + 1;
      tr.setNodeAttribute(at, "id", id);
      return { pos: at, inside };
    }
    case "note":
    case "blockquote":
      liftOut(tr, pos + 2, endOf(unit) - 1);
      tr.setNodeAttribute(pos, "id", id);
      return { pos, inside };
    case "toggle": {
      const title = unit.node.firstChild!;
      const line = paragraph.create();
      const empty = isEmptyToggle(unit.node);
      if (!empty) {
        // The body cannot be empty, so a line stands in it while the others leave.
        const from = pos + 1 + title.nodeSize + line.nodeSize;
        tr.insert(pos + 1 + title.nodeSize, line);
        const to = pos + tr.doc.nodeAt(pos)!.nodeSize - 1;
        const closing = new Slice(Fragment.from(unit.node.type.create()), 1, 0);
        tr.step(new ReplaceAroundStep(from, to + 1, from, to, closing, 1));
      }
      tr.step(
        new ReplaceAroundStep(
          pos,
          pos + tr.doc.nodeAt(pos)!.nodeSize,
          pos + 2,
          pos + 2 + title.content.size,
          new Slice(Fragment.from(paragraph.create({ id })), 0, 0),
          1,
        ),
      );
      return { pos, inside: empty ? 0 : inside };
    }
    default:
      return { pos, inside: 0 };
  }
}

/** Two lists of one kind that touch become one. */
function joinLists(tr: Transaction, at: number): void {
  const $at = tr.doc.resolve(at);
  const { nodeBefore: before, nodeAfter: after } = $at;
  if (before && after && isList(before) && before.type === after.type && canJoin(tr.doc, at)) tr.join(at);
}

function after(doc: DocNode, pos: number, count: number): number {
  let end = pos;
  for (let i = 0; i < count; i++) end += doc.nodeAt(end)!.nodeSize;
  return end;
}

function wrap(tr: Transaction, pos: number, inside: number, kind: TextKind): number {
  const { schema } = tr.doc.type;
  const line = tr.doc.nodeAt(pos)!;
  const { id } = line.attrs;
  const end = after(tr.doc, pos, 1 + inside);
  if (kind === "text" || kind === "heading" || kind === "subheading") {
    if (kind !== "text")
      tr.setNodeMarkup(pos, schema.nodes.heading!, { level: kind === "heading" ? 2 : 3, id });
    joinLists(tr, end);
    return pos;
  }
  if (kind === "toggle") {
    const { toggle, toggleTitle, paragraph } = schema.nodes;
    const box = toggle!.create({ id }, [toggleTitle!.create(), paragraph!.create()]);
    tr.step(
      new ReplaceAroundStep(
        pos,
        pos + line.nodeSize,
        pos + 1,
        pos + line.nodeSize - 1,
        new Slice(Fragment.from(box), 0, 0),
        2,
      ),
    );
    const grown = box.nodeSize - 2;
    if (inside > 0) pullInto(tr, pos + line.nodeSize + grown, end + grown, box, 2);
    return pos;
  }
  const lists = LIST_OF[kind];
  const range = tr.doc.resolve(pos + 1).blockRange(tr.doc.resolve(end - 1));
  if (!range) return pos;
  tr.setNodeAttribute(pos, "id", null);
  if (lists) {
    tr.wrap(range, [{ type: schema.nodes[lists[0]]! }, { type: schema.nodes[lists[1]]!, attrs: { id } }]);
    const size = tr.doc.nodeAt(pos)!.nodeSize;
    joinLists(tr, pos + size);
    const joined = tr.doc.resolve(pos).nodeBefore;
    const same = joined && isList(joined) && joined.type.name === lists[0];
    joinLists(tr, pos);
    return same ? pos - 1 : pos + 1;
  }
  tr.wrap(range, [{ type: schema.nodes[kind === "quote" ? "blockquote" : "note"]!, attrs: { id } }]);
  return pos;
}

/** Turns a block into another kind. Its words, its number and what is inside it stay. Returns its new place. */
export function turnInto(tr: Transaction, unit: Unit, kind: TextKind): number {
  const now = kindOf(tr.doc, unit);
  if (!now || now === kind) return unit.pos;
  const plain = unwrap(tr, unit.pos);
  const line = tr.doc.nodeAt(plain.pos)!;
  // A note or a quote can begin with a list. Then it only loses its frame.
  if (!line.isTextblock) return plain.pos;
  if (line.type.name !== "paragraph")
    tr.setNodeMarkup(plain.pos, tr.doc.type.schema.nodes.paragraph!, { id: line.attrs.id });
  return wrap(tr, plain.pos, plain.inside, kind);
}

/* ---------- Moving ---------- */

/** A copy that has no number yet; the editor gives every block one. */
const withoutIds = (node: DocNode): DocNode => {
  const content: DocNode[] = [];
  node.forEach((child) => void content.push(withoutIds(child)));
  if (node.isText) return node;
  const attrs = "id" in node.attrs && node.type.name !== "mention" ? { ...node.attrs, id: null } : node.attrs;
  return node.type.create(attrs, content, node.marks);
};

/** Takes a block out, and a list or a note with it that would be empty after that. A toggle and a doc keep a line. */
function takeOut(tr: Transaction, pos: number): void {
  const node = tr.doc.nodeAt(pos)!;
  const $pos = tr.doc.resolve(pos);
  const { parent } = $pos;
  if ((isList(parent) || parent.type.name === "note") && parent.childCount === 1) {
    takeOut(tr, $pos.before());
    return;
  }
  tr.delete(pos, pos + node.nodeSize);
}

/** Puts a block at a place between others, as a line where a list is and as a block elsewhere. Returns its place. */
function putAt(tr: Transaction, at: number, node: DocNode, list: DocNode | null): number {
  const { schema } = tr.doc.type;
  const $at = tr.doc.resolve(at);
  if (isList($at.parent)) {
    const type = $at.parent.type.name === "taskList" ? schema.nodes.taskItem! : schema.nodes.listItem!;
    if (isItem(node) || node.type.name === "paragraph") {
      const item = isItem(node)
        ? node.type === type
          ? node
          : type.create({ id: node.attrs.id as string | null }, node.content)
        : type.create({ id: node.attrs.id as string | null }, node.type.create(null, node.content));
      tr.insert(at, item);
      return at;
    }
    // Any other block parts the list.
    if ($at.index() === 0) return putAt(tr, $at.before(), node, list);
    if ($at.index() === $at.parent.childCount) return putAt(tr, $at.after(), node, list);
    const { attrs, type: listType } = $at.parent;
    const goesOn =
      listType.name === "orderedList" ? { ...attrs, start: (attrs.start as number) + $at.index() } : attrs;
    tr.split(at, 1, [{ type: listType, attrs: goesOn }]);
    return putAt(tr, at + 1, node, list);
  }
  if (isItem(node)) {
    tr.insert(at, list!.type.create(list!.type.name === "orderedList" ? null : list!.attrs, node));
    joinLists(tr, at + tr.doc.nodeAt(at)!.nodeSize);
    const before = tr.doc.resolve(at).nodeBefore;
    const joins = before !== null && isList(before) && before.type === list!.type;
    joinLists(tr, at);
    return joins ? at - 1 : at + 1;
  }
  tr.insert(at, node);
  return at;
}

/** Moves a block to a place between others. False when that is inside the block itself. */
export function moveUnitTo(tr: Transaction, unit: Unit, at: number): number | null {
  if (at > unit.pos && at < endOf(unit)) return null;
  if (at === unit.pos || at === endOf(unit)) return unit.pos;
  const { parent } = tr.doc.resolve(unit.pos);
  const list = isItem(unit.node) ? parent : null;
  // The caret goes with the block, to the same letter.
  const { from, to } = tr.selection;
  const inside = from >= unit.pos && to <= endOf(unit) ? { from: from - unit.pos, to: to - unit.pos } : null;
  const nodeWas = tr.selection instanceof NodeSelection;
  const mapped = tr.mapping.maps.length;
  const put = putAt(tr, at, unit.node, list);
  const old = tr.mapping.slice(mapped).map(unit.pos, 1);
  const before = tr.mapping.maps.length;
  takeOut(tr, old);
  const now = tr.mapping.slice(before).map(put, 1);
  const same = tr.doc.nodeAt(now)?.nodeSize === unit.node.nodeSize;
  if (inside && same) {
    if (nodeWas) tr.setSelection(NodeSelection.create(tr.doc, now));
    else
      tr.setSelection(
        TextSelection.between(tr.doc.resolve(now + inside.from), tr.doc.resolve(now + inside.to)),
      );
  } else tr.setSelection(Selection.near(tr.doc.resolve(Math.min(now + 1, tr.doc.content.size))));
  return now;
}

/** The place one step up or down, or null at the edge of the doc. */
export function placeNextTo(doc: DocNode, unit: Unit, direction: -1 | 1): number | null {
  const $pos = doc.resolve(unit.pos);
  const { parent } = $pos;
  const index = $pos.index();
  const sibling = index + direction;
  // The title of a toggle is not a block to pass.
  const first = parent.type.name === "toggle" ? 1 : 0;
  if (sibling >= first && sibling < parent.childCount) {
    if (direction > 0) return endOf(unit) + parent.child(sibling).nodeSize;
    return unit.pos - parent.child(sibling).nodeSize;
  }
  if ($pos.depth === 0) return null;
  const outer = { pos: $pos.before(), node: parent };
  if (isList(parent)) {
    const $outer = doc.resolve(outer.pos);
    // A line at the edge of a list in a line goes next to that line, any other list is left as a whole.
    if (isItem($outer.parent)) return direction > 0 ? $outer.after() : $outer.before();
    return placeNextTo(doc, outer, direction);
  }
  return direction > 0 ? endOf(outer) : outer.pos;
}

export function shiftUnit(tr: Transaction, unit: Unit, direction: -1 | 1): boolean {
  const at = placeNextTo(tr.doc, unit, direction);
  return at !== null && moveUnitTo(tr, unit, at) !== null;
}

/** Whether a block can go into the one before it, and out of the one it is in. */
export function depthMoves(doc: DocNode, unit: Unit): { inside: boolean; out: boolean } {
  const $pos = doc.resolve(unit.pos);
  const before = $pos.nodeBefore;
  if (isItem(unit.node))
    return { inside: before !== null, out: $pos.depth >= 2 && isItem($pos.node($pos.depth - 1)) };
  return { inside: before?.type.name === "toggle", out: isBox($pos.parent) };
}

/** Moves a line of a list into the line before it. */
function sinkItem(tr: Transaction, unit: Unit): void {
  const $pos = tr.doc.resolve(unit.pos);
  const list = $pos.parent.type;
  const { type } = unit.node;
  const nested = $pos.nodeBefore!.lastChild!.type === list;
  const inner = nested ? Fragment.from(type.create()) : Fragment.empty;
  const slice = new Slice(Fragment.from(type.create(null, list.create(null, inner))), nested ? 3 : 1, 0);
  tr.step(
    new ReplaceAroundStep(unit.pos - (nested ? 3 : 1), endOf(unit), unit.pos, endOf(unit), slice, 1, true),
  );
}

/** Moves a line out of the line it is in. The lines after it go inside it, so the order on the page stays. */
function liftNested(tr: Transaction, unit: Unit): void {
  const $pos = tr.doc.resolve(unit.pos);
  const list = $pos.parent;
  const end = endOf(unit);
  const rest = $pos.end();
  if (end < rest) {
    const tail = new Slice(Fragment.from(unit.node.type.create(null, list.type.create())), 1, 0);
    tr.step(new ReplaceAroundStep(end - 1, rest, end, rest, tail, 1, true));
    joinLists(tr, end - 1);
  }
  const item = tr.doc.nodeAt(unit.pos)!;
  const range = new NodeRange(
    tr.doc.resolve(unit.pos + 1),
    tr.doc.resolve(unit.pos + item.nodeSize - 1),
    $pos.depth,
  );
  const target = liftTarget(range);
  if (target !== null) tr.lift(range, target);
  // A to-do inside a bullet has no list of its own kind around it.
  else moveUnitTo(tr, { pos: unit.pos, node: item }, tr.doc.resolve(unit.pos).after($pos.depth - 1));
}

/** Moves a block into the line or the toggle before it, or out of what it is in. */
export function changeDepth(tr: Transaction, unit: Unit, direction: 1 | -1): boolean {
  const { inside, out } = depthMoves(tr.doc, unit);
  if (direction > 0 ? !inside : !out) return false;
  const $pos = tr.doc.resolve(unit.pos);
  if (isItem(unit.node)) {
    if (direction > 0) sinkItem(tr, unit);
    else liftNested(tr, unit);
  } else if (direction > 0) {
    const toggle = $pos.nodeBefore!;
    pullInto(tr, unit.pos, endOf(unit), toggle, isEmptyToggle(toggle) ? 2 : 0);
  } else moveUnitTo(tr, unit, $pos.after());
  return true;
}

/* ---------- Copying, deleting, adding ---------- */

export function duplicateUnit(tr: Transaction, unit: Unit): void {
  const at = endOf(unit);
  tr.insert(at, withoutIds(unit.node));
  tr.setSelection(Selection.near(tr.doc.resolve(at + 1)));
}

/** Deletes a block. What is inside a line or a toggle moves out one step and stays. */
export function removeUnit(tr: Transaction, unit: Unit): void {
  const { node, pos } = unit;
  const hasInside = (isItem(node) || node.type.name === "note") && node.childCount > 1;
  const toggled = node.type.name === "toggle" && !isEmptyToggle(node);
  if (!hasInside && !toggled) {
    takeOut(tr, pos);
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1));
    return;
  }
  const list = tr.doc.resolve(pos).parent;
  const inner = node.childCount === 2 ? node.child(1) : null;
  if (isItem(node) && inner?.type === list.type) {
    const from = pos + 1 + node.firstChild!.nodeSize + 1;
    tr.step(new ReplaceAroundStep(pos, endOf(unit), from, from + inner.content.size, Slice.empty, 0));
    tr.setSelection(Selection.near(tr.doc.resolve(pos + 1)));
    return;
  }
  const plain = unwrap(tr, pos);
  tr.delete(plain.pos, plain.pos + tr.doc.nodeAt(plain.pos)!.nodeSize);
  joinLists(tr, plain.pos);
  tr.setSelection(Selection.near(tr.doc.resolve(plain.pos)));
}

/** An empty line below a block: a line of the same kind in a list, and text elsewhere. Returns where it stands. */
export function addLineBelow(tr: Transaction, unit: Unit): number {
  const { paragraph } = tr.doc.type.schema.nodes;
  const at = endOf(unit);
  const line = paragraph!.create();
  tr.insert(at, isItem(unit.node) ? unit.node.type.create(null, line) : line);
  tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
  return at;
}

/** Puts a block without lines, or a table, in the place of an empty line or below a block. The caret goes behind it. */
export function insertNode(tr: Transaction, unit: Unit, node: DocNode): number {
  const words = lineOf(unit);
  const empty = words !== null && unit.node.textContent === "" && words.node.content.size === 0;
  let at = unit;
  if (empty && unit.node.type.name !== "paragraph" && unit.node.childCount <= 1) {
    const { pos } = unwrap(tr, unit.pos);
    at = { pos, node: tr.doc.nodeAt(pos)! };
  }
  let pos: number;
  if (empty && at.node.type.name === "paragraph") {
    pos = at.pos;
    tr.replaceWith(pos, endOf(at), node);
  } else pos = putAt(tr, endOf(at), node, null);
  const end = pos + node.nodeSize;
  if (!tr.doc.resolve(end).nodeAfter) tr.insert(end, tr.doc.type.schema.nodes.paragraph!.create());
  const table = node.type.name === "table";
  tr.setSelection(Selection.near(tr.doc.resolve(table ? pos + 1 : end), 1));
  return pos;
}

/* ---------- Dragging ---------- */

/** Where a block goes that is held over the own line of another one: above it, or below it and then inside it. */
export function dropPlace(over: Unit, below: boolean, closed = false): number {
  if (!below) return over.pos;
  const { node, pos } = over;
  const first = pos + 1 + (node.firstChild?.nodeSize ?? 0);
  if (isBox(node) && node.childCount > 1 && !closed) return first;
  if (isItem(node) && node.childCount > 1 && isList(node.child(1))) return first + 1;
  return endOf(over);
}
