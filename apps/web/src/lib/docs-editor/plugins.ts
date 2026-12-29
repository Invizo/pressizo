import { isUnit, newBlockId, unnumbered } from "@studio/core/docs/schema";
import { isInTable } from "@tiptap/pm/tables";
import type { Node as DocNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { docsText as t } from "../docs-text";
import { FROM_OTHERS, placeHere, type DocReader } from "./sync";

/** Gives every new block a number. Only this page's own changes: the others number theirs themselves. */
export const blockNumbers = () =>
  new Plugin({
    appendTransaction(transactions, _before, state) {
      if (!transactions.some((tr) => tr.docChanged && !tr.getMeta(FROM_OTHERS))) return null;
      const places = unnumbered(state.doc);
      if (places.length === 0) return null;
      const { tr } = state;
      for (const pos of places) tr.setNodeAttribute(pos, "id", newBlockId());
      return tr;
    },
  });

/* ---------- Words in empty lines ---------- */

/** Says in an empty line what can be done there: where the caret is, and in a doc that is still empty. */
export const hints = (isEditable: () => boolean) =>
  new Plugin({
    props: {
      decorations(state) {
        if (!isEditable()) return null;
        const { doc, selection } = state;
        const found: Decoration[] = [];
        const add = (node: DocNode, pos: number, hint: string) =>
          found.push(Decoration.node(pos, pos + node.nodeSize, { "data-hint": hint }));
        const blank = doc.childCount === 1 && doc.firstChild!.type.name === "paragraph";
        if (blank && doc.firstChild!.content.size === 0) add(doc.firstChild!, 0, t.page.placeholderFirst);
        else {
          const { $head, empty } = selection;
          const line = $head.parent;
          if (empty && line.isTextblock && line.content.size === 0 && $head.depth > 0 && !isInTable(state)) {
            const name = line.type.name;
            const parent = $head.node(-1);
            const hint =
              name === "heading"
                ? line.attrs.level === 3
                  ? t.kinds.subheading
                  : t.kinds.heading
                : name === "toggleTitle"
                  ? t.kinds.toggle
                  : isUnit(line, parent)
                    ? t.page.placeholderLine
                    : parent.type.name === "taskItem"
                      ? t.kinds.todo
                      : null;
            if (hint) add(line, $head.before(), hint);
          }
        }
        return DecorationSet.create(doc, found);
      },
    },
  });

/* ---------- Who else is here ---------- */

export const caretsKey = new PluginKey<DecorationSet>("docCarets");
export type Caret = Pick<DocReader, "client" | "name" | "anchor" | "head"> & { tone: number };

function caretDom(caret: Caret): HTMLElement {
  const el = document.createElement("span");
  el.className = "doc-caret";
  el.dataset.tone = String(caret.tone);
  const name = document.createElement("span");
  name.className = "doc-caret-name";
  name.textContent = caret.name;
  // Who is here is said once above the doc. A name between the letters would be read into the words.
  el.setAttribute("aria-hidden", "true");
  el.append(name);
  return el;
}

/** Shows where the others write. Set it with `setMeta(caretsKey, carets)`. */
export const carets = () =>
  new Plugin<DecorationSet>({
    key: caretsKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set, _before, state) {
        const now = tr.getMeta(caretsKey) as Caret[] | undefined;
        if (!now) return set.map(tr.mapping, tr.doc);
        const found = now.flatMap((caret) => {
          if (caret.anchor === null || caret.head === null) return [];
          const head = placeHere(state, caret.head);
          const anchor = placeHere(state, caret.anchor);
          const [from, to] = [Math.min(anchor, head), Math.max(anchor, head)];
          return [
            Decoration.widget(head, () => caretDom(caret), {
              key: `${caret.client} ${caret.name} ${caret.tone}`,
              side: 10,
              ignoreSelection: true,
            }),
            ...(from < to
              ? [Decoration.inline(from, to, { class: "doc-marked", "data-tone": String(caret.tone) })]
              : []),
          ];
        });
        return DecorationSet.create(tr.doc, found);
      },
    },
    props: { decorations: (state) => caretsKey.getState(state) },
  });

/* ---------- Comments beside their block ---------- */

export const commentsKey = new PluginKey<{ counts: Map<string, number>; set: DecorationSet }>("docComments");

export const commentMarks = (onOpen: (blockId: string) => void) => {
  const draw = (doc: DocNode, counts: Map<string, number>) => {
    const found: Decoration[] = [];
    if (counts.size > 0)
      doc.descendants((node, pos, parent) => {
        const count = isUnit(node, parent) ? counts.get(node.attrs.id as string) : undefined;
        if (count) {
          const id = node.attrs.id as string;
          const dom = () => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "doc-comments";
            button.contentEditable = "false";
            button.textContent = String(count);
            button.setAttribute("aria-label", t.page.comments(count));
            button.addEventListener("mousedown", (e) => e.preventDefault());
            button.addEventListener("click", () => onOpen(id));
            return button;
          };
          found.push(
            Decoration.widget(node.isTextblock || !node.isLeaf ? pos + 1 : pos, dom, {
              key: `comments ${id} ${count}`,
              side: -1,
              ignoreSelection: true,
              stopEvent: () => true,
            }),
          );
        }
        return !node.isTextblock;
      });
    return DecorationSet.create(doc, found);
  };
  return new Plugin({
    key: commentsKey,
    state: {
      init: () => ({ counts: new Map<string, number>(), set: DecorationSet.empty }),
      apply(tr, old) {
        const counts = tr.getMeta(commentsKey) as Map<string, number> | undefined;
        if (counts) return { counts, set: draw(tr.doc, counts) };
        return tr.docChanged && old.counts.size > 0
          ? { counts: old.counts, set: draw(tr.doc, old.counts) }
          : old;
      },
    },
    props: { decorations: (state) => commentsKey.getState(state)?.set },
  });
};

/* ---------- "/" and "@" ---------- */

export type Asking = {
  sign: "/" | "@";
  /** Where the sign stands; the words after it follow. With `bare` there is no sign, because a button asked. */
  from: number;
  bare: boolean;
  words: string;
};
export const askingKey = new PluginKey<Asking | null>("docAsking");
const LONGEST = 40;

/** Opens the list at the caret without a sign in the text. */
export const ask = (tr: Transaction, sign: "/" | "@"): Transaction =>
  tr.setMeta(askingKey, { sign, from: tr.selection.head, bare: true, words: "" } satisfies Asking);
export const stopAsking = (tr: Transaction): Transaction => tr.setMeta(askingKey, null);

/** The place of the sign and the words, which go when something was chosen. */
export const askedRange = (asking: Asking) => ({
  from: asking.from,
  to: asking.from + (asking.bare ? 0 : 1) + asking.words.length,
});

function follow(tr: Transaction, before: Asking): Asking | null {
  const from = tr.mapping.map(before.from, before.bare ? -1 : 1);
  const { $head, empty } = tr.selection;
  const start = $head.start();
  if (!empty || !$head.parent.isTextblock || from < start || from > $head.pos) return null;
  const text = $head.parent.textBetween(from - start, $head.parentOffset, undefined, "\ufffc");
  if (!before.bare && text[0] !== before.sign) return null;
  const words = before.bare ? text : text.slice(1);
  // A space right after the sign is a sentence, not a question.
  if (words.length > LONGEST || /^\s|\s{2}|\ufffc/.test(words)) return null;
  return { ...before, from, words };
}

/** A sign that was typed now, at the start of a line or after a space. */
function typed(tr: Transaction, state: EditorState): Asking | null {
  if (!tr.docChanged || tr.getMeta(FROM_OTHERS) || tr.getMeta("history$") || tr.getMeta("paste")) return null;
  const { $head, empty } = tr.selection;
  if (!empty || !$head.parent.isTextblock || $head.parentOffset === 0) return null;
  const grown = tr.steps.length === 1 && tr.doc.content.size - tr.before.content.size;
  const text = $head.parent.textBetween(
    Math.max(0, $head.parentOffset - 2),
    $head.parentOffset,
    undefined,
    " ",
  );
  const sign = text.at(-1);
  if (grown !== 1 || (sign !== "/" && sign !== "@")) return null;
  if (text.length > 1 && !/[\s(]/.test(text[0]!)) return null;
  if (sign === "/" && isInTable(state)) return null;
  return { sign, from: $head.pos - 1, bare: false, words: "" };
}

export type AskingKeys = {
  onKey: ((event: KeyboardEvent) => boolean) | null;
  listId: string;
};

/** Follows what is written after "/" or "@". The list itself is drawn by the page and gets the keys first. */
export const asking = (keys: AskingKeys) =>
  new Plugin<Asking | null>({
    key: askingKey,
    state: {
      init: () => null,
      apply(tr, before, _old, state) {
        const set = tr.getMeta(askingKey) as Asking | null | undefined;
        if (set !== undefined) return set;
        if (before) return follow(tr, before);
        return typed(tr, state);
      },
    },
    props: {
      handleKeyDown(view, event) {
        if (!askingKey.getState(view.state) || event.isComposing) return false;
        if (event.key === "Escape") {
          view.dispatch(stopAsking(view.state.tr));
          return true;
        }
        return keys.onKey?.(event) ?? false;
      },
      handleDOMEvents: {
        blur(view) {
          if (askingKey.getState(view.state)) view.dispatch(stopAsking(view.state.tr));
          return false;
        },
      },
      attributes: (state): Record<string, string> =>
        askingKey.getState(state) ? { "aria-autocomplete": "list", "aria-controls": keys.listId } : {},
    },
  });
