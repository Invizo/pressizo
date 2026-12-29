import { plainLinks } from "@studio/core/blog/link-options";

export type UnsupportedPart =
  "taskList" | "footnote" | "strikethrough" | "divider" | "heading" | "referenceLink" | "html";

/** Code is quoted text: a table or a tag inside it is not a table or a tag. */
const withoutCode = (body: string) =>
  body
    .replace(/\r\n?/g, "\n")
    .replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[^\n]*(?=\n|$)|(?![\s\S]))/gm, "")
    .replace(/(`+)[^`][\s\S]*?\1/g, "");

const PARTS: [UnsupportedPart, RegExp][] = [
  ["taskList", /^\s*[-*+] \[[ xX]\] /m],
  ["footnote", /\[\^[^\]\n]+\]/],
  ["strikethrough", /~~[^~\n]+~~/],
  ["divider", /(?:^|\n\n) {0,3}(?:-[ \t]*){3,}(?=\n|$)|^ {0,3}(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/m],
  ["heading", /^ {0,3}(?:#|#{4,6}) /m],
  ["referenceLink", /^ {0,3}\[[^\]^\n][^\]\n]*\]: \S/m],
  ["html", /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i],
];

/**
 * Names the part of a body the visual editor cannot keep, so the note can say what to look for. It only
 * words the note: whether a post opens in Visual is decided by `checkBody`, which compares the whole text.
 */
export function unsupportedPart(body: string): UnsupportedPart | null {
  // The tag of a link with options is one the editor knows.
  const text = plainLinks(withoutCode(body));
  return PARTS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
