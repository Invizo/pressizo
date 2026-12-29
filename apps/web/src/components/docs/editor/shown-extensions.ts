import { docExtensions } from "@studio/core/docs/schema";
import type { Extensions } from "@tiptap/core";
import type { Node as DocNode } from "@tiptap/pm/model";
import { docsText as t } from "../../../lib/docs-text";
import { mentionInEditor, ToggleInEditor, type MentionUse } from "../../../lib/docs-editor/node-views";
import { liveBlocks } from "./live-blocks";

/** The blocks of a doc as they look on a page: with names, states and pictures instead of numbers. */
export function shownExtensions(use: MentionUse): Extensions {
  return docExtensions().map((e) => {
    if (e.name === "toggle") return ToggleInEditor;
    // In a box of its own a wide table scrolls without moving the text.
    if (e.name === "table") return e.configure({ renderWrapper: true });
    if (e.name === "taskItem")
      return e.configure({
        nested: true,
        a11y: { checkboxLabel: (node: DocNode) => node.firstChild?.textContent || t.kinds.todo },
      });
    if (e.name === "mention") return mentionInEditor(use);
    return liveBlocks.find((live) => live.name === e.name) ?? e;
  });
}
