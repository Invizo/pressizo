import { Extension, type Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { NodeSelection, Selection, TextSelection } from "@tiptap/pm/state";
import { isInTable } from "@tiptap/pm/tables";
import {
  addLineBelow,
  changeDepth,
  currentUnit,
  duplicateUnit,
  kindOf,
  shiftUnit,
  turnInto,
  type Unit,
} from "./blocks";
import { isClosed, openAround, turnToggle } from "./node-views";

/** What only the page can do. Each gets the block the caret is in. */
export type PageKeys = {
  menu: (unit: Unit) => void;
  comment: (unit: Unit) => void;
  link: () => void;
  /** Out of the text, to the next control. */
  leave: () => void;
  /** Up from the first line. */
  title: () => void;
};

/** Changes the block the caret is in. True: the key was for it, also when there was nothing to change. */
function onUnit(editor: Editor, change: (tr: Transaction, unit: Unit) => boolean | void): boolean {
  const unit = currentUnit(editor.state);
  if (!unit || !editor.isEditable) return false;
  const { tr } = editor.state;
  if (change(tr, unit) !== false && tr.docChanged) editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** Enter in the title of a toggle: into it when it is open, below it when it is closed. */
function enterInToggle(editor: Editor): boolean {
  const { state, view } = editor;
  const { $head, empty } = state.selection;
  if (!empty || $head.parent.type.name !== "toggleTitle") return false;
  const pos = $head.before(-1);
  const toggle = $head.node(-1);
  const { tr } = state;
  if ($head.parent.content.size === 0 && toggle.childCount === 2 && toggle.child(1).content.size === 0) {
    turnInto(tr, { pos, node: toggle }, "text");
    view.dispatch(tr);
    return true;
  }
  const rest = $head.parent.slice($head.parentOffset).content;
  if (isClosed(view, pos) && rest.size === 0) {
    const at = pos + toggle.nodeSize;
    const { toggle: type, toggleTitle, paragraph } = state.schema.nodes;
    tr.insert(at, type!.create(null, [toggleTitle!.create(), paragraph!.create()]));
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView());
    return true;
  }
  const inside = $head.after();
  const first = toggle.child(1);
  if (rest.size > 0 || first.type.name !== "paragraph" || first.content.size > 0) {
    tr.insert(inside, state.schema.nodes.paragraph!.create(null, rest));
    if (rest.size > 0) tr.delete($head.pos, $head.end());
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(inside, -1) + 1)));
  view.dispatch(tr.scrollIntoView());
  turnToggle(view, pos, true);
  return true;
}

/** Enter in an empty last line of a toggle or a note goes on below it. */
function leaveBox(editor: Editor): boolean {
  const { $head, empty } = editor.state.selection;
  if (!empty || $head.parent.type.name !== "paragraph" || $head.parent.content.size > 0 || $head.depth < 2)
    return false;
  const box = $head.node(-1);
  const last = $head.index(-1) === box.childCount - 1;
  const least = box.type.name === "toggle" ? 2 : 1;
  if ((box.type.name !== "toggle" && box.type.name !== "note") || !last || box.childCount <= least)
    return false;
  return onUnit(editor, (tr, unit) => changeDepth(tr, unit, -1));
}

/** At the start of a block Backspace makes it plain text first, and joins it with the line above only after that. */
function backspace(editor: Editor): boolean {
  const { state } = editor;
  const { $head, empty } = state.selection;
  if (!empty || $head.parentOffset > 0 || isInTable(state)) return false;
  const unit = currentUnit(state);
  if (!unit) return false;
  const kind = kindOf(state.doc, unit);
  const own = unit.node.isTextblock ? unit.pos + 1 : unit.pos + 2;
  if (!kind || kind === "text" || $head.pos !== own) return false;
  return onUnit(editor, (tr) => void turnInto(tr, unit, "text"));
}

/** Follows the link of a block that was marked, or goes into a marked table, for whoever has no mouse. */
function openMarked(editor: Editor): boolean {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection)) return false;
  const dom = editor.view.nodeDOM(selection.from);
  if (selection.node.type.name === "tableView" && dom instanceof Element) {
    const cell = dom.querySelector<HTMLElement>('[role="grid"] [tabindex="0"]');
    (cell ?? dom.querySelector<HTMLElement>("button, a, input"))?.focus();
    return true;
  }
  const link = dom instanceof Element ? dom.querySelector<HTMLElement>("a, [data-open]") : null;
  link?.click();
  return link !== null;
}

export const docKeys = (page: PageKeys) =>
  Extension.create({
    name: "docKeys",
    priority: 900,
    addKeyboardShortcuts() {
      const { editor } = this;
      const move = (direction: 1 | -1) => () =>
        onUnit(editor, (tr, unit) => shiftUnit(tr, unit, direction)) || true;
      const depth = (direction: 1 | -1) => () => {
        if (isInTable(editor.state)) return false;
        onUnit(editor, (tr, unit) => changeDepth(tr, unit, direction));
        return true;
      };
      const withUnit = (run: (unit: Unit) => void) => () => {
        const unit = currentUnit(editor.state);
        if (unit) run(unit);
        return true;
      };
      return {
        Tab: depth(1),
        "Shift-Tab": depth(-1),
        "Alt-Shift-ArrowUp": move(-1),
        "Alt-Shift-ArrowDown": move(1),
        "Mod-Shift-d": () => onUnit(editor, duplicateUnit) || true,
        "Mod-/": withUnit(page.menu),
        "Mod-Alt-m": withUnit(page.comment),
        // Without marked words the same keys open the search of the Studio.
        "Mod-k": () => {
          if (editor.state.selection.empty && !editor.isActive("link")) return false;
          page.link();
          return true;
        },
        "Mod-Enter": () => {
          if (isInTable(editor.state)) return false;
          const unit = currentUnit(editor.state);
          if (!unit) return false;
          const { name } = unit.node.type;
          if (name === "toggle") turnToggle(editor.view, unit.pos, null);
          else if (name === "taskItem")
            onUnit(
              editor,
              (tr, { pos, node }) =>
                void tr.setNodeAttribute(pos, "checked", !(node.attrs.checked as boolean)),
            );
          else onUnit(editor, (tr) => void addLineBelow(tr, unit));
          return true;
        },
        Enter: () => openMarked(editor) || enterInToggle(editor) || leaveBox(editor),
        Backspace: () => backspace(editor),
        ArrowUp: () => {
          const { selection } = editor.state;
          const first = selection.empty && selection.$head.pos <= Selection.atStart(editor.state.doc).head;
          const top = selection.$head.depth > 0 && selection.$head.before(1) === 0;
          if (!first && !(top && selection.empty && editor.view.endOfTextblock("up"))) return false;
          if (top && editor.state.doc.firstChild!.isTextblock) {
            page.title();
            return true;
          }
          return false;
        },
        Escape: () => {
          page.leave();
          return true;
        },
      };
    },
    // A caret that comes into a closed toggle, for example with the undo key, opens it.
    onSelectionUpdate() {
      const { selection } = this.editor.state;
      const { $head } = selection;
      if (!selection.empty || $head.parent.type.name === "toggleTitle") return;
      for (let depth = $head.depth; depth > 0; depth--)
        if ($head.node(depth).type.name === "toggle" && isClosed(this.editor.view, $head.before(depth)))
          return openAround(this.editor.view, $head.pos);
    },
  });
