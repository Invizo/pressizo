import { Mention, Toggle, type MentionKind } from "@studio/core/docs/schema";
import type { Node as DocNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { docsText as t } from "../docs-text";
import { mentionName, type DayUse, type NamesStore } from "./names";
import { FROM_OTHERS } from "./sync";
import { isToggleOpen, setToggleOpen } from "./toggles";

/** The two blocks that are drawn without React: a toggle holds text, and a page can have hundreds of mentions. */

const ARROW =
  '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 5.5 4.5 4.5L8 14.5"/></svg>';

export class ToggleView implements NodeView {
  readonly dom = document.createElement("div");
  readonly contentDOM = document.createElement("div");
  private readonly button = document.createElement("button");
  private id: string | null;
  open: boolean;

  constructor(node: DocNode) {
    this.id = node.attrs.id as string | null;
    this.open = isToggleOpen(this.id);
    this.dom.className = "doc-toggle";
    this.button.type = "button";
    this.button.contentEditable = "false";
    this.button.innerHTML = ARROW;
    this.button.addEventListener("mousedown", (e) => e.preventDefault());
    this.button.addEventListener("click", () => this.set(!this.open));
    this.contentDOM.className = "doc-toggle-body";
    this.dom.append(this.button, this.contentDOM);
    this.dom.addEventListener("doc-toggle", (e) => {
      if (e.target !== this.dom) return;
      this.set((e as CustomEvent<boolean | null>).detail ?? !this.open);
    });
    this.draw();
  }

  private set(open: boolean): void {
    this.open = open;
    setToggleOpen(this.id, open);
    this.draw();
  }

  private draw(): void {
    if (this.id) this.dom.id = `b-${this.id}`;
    this.dom.dataset.open = String(this.open);
    this.button.setAttribute("aria-expanded", String(this.open));
    this.button.setAttribute("aria-label", this.open ? t.block.toggleClose : t.block.toggleOpen);
  }

  update(node: DocNode): boolean {
    if (node.type.name !== "toggle") return false;
    const id = node.attrs.id as string | null;
    if (id !== this.id) {
      this.id = id;
      if (this.open) setToggleOpen(id, true);
      this.draw();
    }
    return true;
  }

  ignoreMutation(mutation: { type: string; target: Node }): boolean {
    return mutation.type !== "selection" && !this.contentDOM.contains(mutation.target);
  }
  stopEvent(event: Event): boolean {
    return this.button.contains(event.target as Node);
  }
}

/** Opens or closes a toggle from outside, for example with a key. Null turns it over. */
export function turnToggle(view: EditorView, pos: number, open: boolean | null): void {
  const dom = view.nodeDOM(pos);
  if (dom instanceof HTMLElement) dom.dispatchEvent(new CustomEvent("doc-toggle", { detail: open }));
}

export const isClosed = (view: EditorView, pos: number): boolean => {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement && dom.dataset.open === "false";
};

/** Opens every toggle around a place, so it can be seen. */
export function openAround(view: EditorView, pos: number): void {
  const $pos = view.state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--)
    if ($pos.node(depth).type.name === "toggle") turnToggle(view, $pos.before(depth), true);
}

const togglesIn = (doc: DocNode): Set<string> => {
  const found = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "toggle" && node.attrs.id) found.add(node.attrs.id as string);
    return !node.isTextblock;
  });
  return found;
};

/** A toggle this person just made is open, so that what belongs in it can be written. */
export const newToggles = () => {
  const key = new PluginKey<Set<string>>("docNewToggles");
  return new Plugin<Set<string>>({
    key,
    state: {
      init: (_config, state) => togglesIn(state.doc),
      apply(tr, known, _before, state) {
        if (!tr.docChanged) return known;
        const now = togglesIn(state.doc);
        if (!tr.getMeta(FROM_OTHERS)) for (const id of now) if (!known.has(id)) setToggleOpen(id, true);
        return now;
      },
    },
  });
};

export type MentionUse = {
  names: NamesStore;
  day: DayUse;
  /** Opens a page of the Studio. */
  go: (href: string, newTab: boolean) => void;
};

class MentionView implements NodeView {
  dom: HTMLElement;
  private readonly forget: () => void;

  constructor(
    private node: DocNode,
    private readonly use: MentionUse,
  ) {
    this.dom = document.createElement("span");
    this.dom.className = "doc-mention";
    this.dom.addEventListener("click", (e) => {
      const link = (e.target as Element).closest("a");
      if (!link) return;
      e.preventDefault();
      use.go(link.getAttribute("href")!, e.metaKey || e.ctrlKey);
    });
    this.forget = use.names.subscribe(() => this.draw());
    this.draw();
  }

  private draw(): void {
    const kind = this.node.attrs.kind as MentionKind;
    const { words, href, quiet } = mentionName(
      kind,
      this.node.attrs.id as string,
      this.use.names,
      this.use.day,
    );
    this.dom.dataset.kind = kind;
    this.dom.toggleAttribute("data-quiet", quiet);
    if (!href) {
      this.dom.textContent = words;
      return;
    }
    const link = document.createElement("a");
    link.href = href;
    link.textContent = words;
    link.draggable = false;
    this.dom.replaceChildren(link);
  }

  update(node: DocNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.draw();
    return true;
  }
  ignoreMutation(): boolean {
    return true;
  }
  destroy(): void {
    this.forget();
  }
}

export const ToggleInEditor = Toggle.extend({
  addNodeView() {
    return ({ node }) => new ToggleView(node as DocNode);
  },
});

export const mentionInEditor = (use: MentionUse) =>
  Mention.extend({
    addNodeView() {
      return ({ node }) => new MentionView(node as DocNode, use);
    },
  });
