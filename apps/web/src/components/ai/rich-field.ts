import type { BodyEditorHandle } from "../posts/rich-editor";
import type { AiField } from "./ai-assist";

/**
 * The AI panel's view of the blog body editor (visual or Markdown mode). `read` takes the plain text and the
 * selection; `apply` replaces only what the panel targeted and refuses (returns false) when the text or the
 * selection is not what it was when the button was pressed, so a suggestion never lands on text that moved.
 */
export function richField(handle: () => BodyEditorHandle | null): AiField {
  return {
    read() {
      const h = handle();
      if (!h) return { value: "", start: 0, end: 0 };
      const { text, start, end } = h.snapshot();
      return { value: text, start, end };
    },
    apply(snapshot, target, suggestion) {
      const h = handle();
      if (!h) return false;
      const now = h.snapshot();
      if (now.text !== snapshot.value || now.start !== snapshot.start || now.end !== snapshot.end)
        return false;
      if (target.scope === "whole") h.replaceAll(suggestion);
      else h.replaceSelection(suggestion);
      return true;
    },
  };
}
