import { Editor } from "@tiptap/core";
import { blogExtensions } from "./extensions";

export type BodyCheck = { ok: true } | { ok: false; reason: "changed" | "remote_image" | "unreadable" };

/** Line endings and the final newline are not content: the site and the editor both ignore them. */
export function normalizeBody(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
}

type Node = { type?: string; attrs?: { src?: unknown }; content?: Node[] };

function hasRemoteImage(node: Node): boolean {
  if (node.type === "image") {
    const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
    if (!src.startsWith("/") || src.startsWith("//")) return true;
  }
  return (node.content ?? []).some(hasRemoteImage);
}

/**
 * Decides whether a stored body can be opened in the visual editor. The body is parsed and written back;
 * if anything but line endings and the final newline differs, or an image is not a library address, the
 * post must open in Markdown mode so it is never rewritten behind the member's back.
 */
export function checkBody(body: string): BodyCheck {
  let editor: Editor | null = null;
  try {
    editor = new Editor({ extensions: blogExtensions(), content: body, contentType: "markdown" });
    if (hasRemoteImage(editor.getJSON() as Node)) return { ok: false, reason: "remote_image" };
    const again = editor.getMarkdown();
    return normalizeBody(again) === normalizeBody(body) ? { ok: true } : { ok: false, reason: "changed" };
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    editor?.destroy();
  }
}
