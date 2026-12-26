/** What the buttons and keys of the Markdown editor do to the text. Pure: the field only applies the result. */
import { insertText, lineBounds, type Snap } from "./post-text";

type InlineAction = "bold" | "italic" | "code";
type LineAction = "h2" | "h3" | "quote" | "ul" | "ol" | "task";
export type MarkdownAction = InlineAction | LineAction | "link";

const HEADING = /^#{1,6} +/;
const QUOTE = /^> ?/;
/** Indent, bullet, number, the sign after the number, and the box of a task. */
const LIST = /^(\s*)(?:([-*+])|(\d{1,9})([.)])) +(\[[ xX]\] +)?/;
const ADDRESS = /^(?:https?:\/\/|mailto:)\S+$/i;
const LETTER = /[\p{L}\p{N}\p{M}]/u;
const MARKS: Record<InlineAction, string> = { bold: "**", italic: "_", code: "`" };

export function applyMarkdown(text: string, start: number, end: number, action: MarkdownAction): Snap {
  switch (action) {
    case "bold":
    case "italic":
      return toggleAround(text, start, end, MARKS[action], MARKS[action]);
    case "code":
      return text.slice(start, end).includes("\n")
        ? toggleFence(text, start, end)
        : toggleAround(text, start, end, "`", "`");
    case "link":
      return link(text, start, end);
    default:
      return toggleLines(text, start, end, action);
  }
}

/** The selection without the spaces at its ends, or the word around the caret. */
function target(text: string, start: number, end: number): [number, number] {
  let [s, e] = [start, end];
  if (s === e) {
    while (s > 0 && LETTER.test(text[s - 1]!)) s--;
    while (e < text.length && LETTER.test(text[e]!)) e++;
    return [s, e];
  }
  while (s < e && /\s/.test(text[s]!)) s++;
  while (e > s && /\s/.test(text[e - 1]!)) e--;
  return [s, e];
}

function toggleAround(text: string, start: number, end: number, open: string, close: string): Snap {
  const [s, e] = target(text, start, end);
  const chosen = text.slice(s, e);
  const place = (shift: number, length: number): { start: number; end: number } =>
    start === end
      ? { start: start + shift, end: start + shift }
      : { start: s + shift, end: s + shift + length };
  if (text.slice(0, s).endsWith(open) && text.slice(e).startsWith(close))
    return {
      text: text.slice(0, s - open.length) + chosen + text.slice(e + close.length),
      ...place(-open.length, chosen.length),
    };
  if (chosen.length >= open.length + close.length && chosen.startsWith(open) && chosen.endsWith(close)) {
    const bare = chosen.slice(open.length, -close.length);
    return { text: text.slice(0, s) + bare + text.slice(e), ...place(0, bare.length) };
  }
  return {
    text: text.slice(0, s) + open + chosen + close + text.slice(e),
    ...place(open.length, chosen.length),
  };
}

/** A fence only counts on a line of its own. */
function toggleFence(text: string, start: number, end: number): Snap {
  if (text.slice(0, start).endsWith("```\n") && text.slice(end).startsWith("\n```"))
    return toggleAround(text, start, end, "```\n", "\n```");
  const before = start > 0 && text[start - 1] !== "\n" ? "\n" : "";
  const after = end < text.length && text[end] !== "\n" ? "\n" : "";
  return toggleAround(text, start, end, `${before}\`\`\`\n`, `\n\`\`\`${after}`);
}

/** The marks of one family replace each other: a bulleted line becomes a numbered one, not both. */
const LINES: Record<
  LineAction,
  { family: RegExp; has: (line: string) => boolean; mark: (n: number) => string }
> = {
  h2: { family: HEADING, has: (l) => /^## /.test(l), mark: () => "## " },
  h3: { family: HEADING, has: (l) => /^### /.test(l), mark: () => "### " },
  quote: { family: QUOTE, has: (l) => QUOTE.test(l), mark: () => "> " },
  ul: { family: LIST, has: (l) => isList(l, "ul"), mark: () => "- " },
  ol: { family: LIST, has: (l) => isList(l, "ol"), mark: (n) => `${n}. ` },
  task: { family: LIST, has: (l) => isList(l, "task"), mark: () => "- [ ] " },
};

function isList(line: string, kind: "ul" | "ol" | "task"): boolean {
  const m = LIST.exec(line);
  return !!m && (m[5] ? "task" : m[3] ? "ol" : "ul") === kind;
}

function toggleLines(text: string, start: number, end: number, action: LineAction): Snap {
  const { family, has, mark } = LINES[action];
  // A selection that ends at the start of a line does not touch that line.
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const { from, to } = lineBounds(text, start, last);
  const lines = text.slice(from, to).split("\n");
  // An empty line stays empty between items, but belongs to a quote.
  const counts = (line: string) => lines.length === 1 || action === "quote" || line.trim() !== "";
  const off = lines.filter(counts).every(has);
  let n = 0;
  const changed = lines.map((line) => {
    if (!counts(line)) return line;
    const indent = family === LIST ? (LIST.exec(line)?.[1] ?? "") : "";
    const bare = line.replace(family, "");
    if (off) return indent + bare;
    return action === "quote" && line === "" && lines.length > 1 ? ">" : indent + mark(++n) + bare;
  });
  const out = changed.join("\n");
  const next = text.slice(0, from) + out + text.slice(to);
  if (start !== end) return { text: next, start: from, end: from + out.length };
  const caret = Math.max(from, start + out.length - (to - from));
  return { text: next, start: caret, end: caret };
}

function link(text: string, start: number, end: number): Snap {
  const [s, e] = target(text, start, end);
  const chosen = text.slice(s, e);
  const known = ADDRESS.test(chosen);
  const [words, address] = known ? ["", chosen] : [chosen, "https://"];
  const next = `${text.slice(0, s)}[${words}](${address})${text.slice(e)}`;
  if (!words) return { text: next, start: s + 1, end: s + 1 };
  const at = s + words.length + 3;
  return { text: next, start: at, end: at + address.length };
}

/** An address pasted over words makes them a link. null when it is an ordinary paste. */
export function pasteAddress(text: string, start: number, end: number, pasted: string): Snap | null {
  const address = pasted.trim();
  const words = text.slice(start, end);
  if (!ADDRESS.test(address) || !words.trim() || words.includes("\n") || ADDRESS.test(words.trim()))
    return null;
  // The address the link button left selected is there to be replaced.
  if (text.slice(0, start).endsWith("](")) return null;
  return insertText(text, start, end, `[${words}](${/[()]/.test(address) ? `<${address}>` : address})`);
}

/** Enter inside a list: a new item, or the end of the list when the item is empty. null outside a list. */
export function continueMarkdownList(text: string, caret: number): Snap | null {
  const { from, to } = lineBounds(text, caret, caret);
  const line = text.slice(from, to);
  const m = LIST.exec(line);
  if (!m || caret < from + m[0].length) return null;
  if (line === m[0]) return { text: text.slice(0, from) + text.slice(to), start: from, end: from };
  const mark = m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2];
  // The space the caret stood before would otherwise start the new item.
  const rest = text.slice(caret, to).length - text.slice(caret, to).trimStart().length;
  return insertText(text, caret, caret + rest, `\n${m[1]}${mark} ${m[5] ? "[ ] " : ""}`);
}

type Key = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

/** GitHub's shortcuts. On a Mac only Command counts, because Control with B, E and K moves the caret there. */
export function shortcutAction(e: Key, mac: boolean): MarkdownAction | "preview" | null {
  if (e.altKey || !(mac ? e.metaKey : e.ctrlKey)) return null;
  const key = e.key.toLowerCase();
  if (!e.shiftKey) return ({ b: "bold", i: "italic", e: "code", k: "link" } as const)[key] ?? null;
  // What Shift and a number type depends on the keyboard layout, so these go by the place of the key.
  const byPlace = ({ Digit7: "ol", Digit8: "ul", Period: "quote" } as const)[e.code];
  return byPlace ?? ({ l: "task", p: "preview" } as const)[key] ?? null;
}

/** The shortcut of an action as [keys for a tooltip, keys for `aria-keyshortcuts`]. */
export function shortcutLabel(action: string, mac: boolean): [string, string] | undefined {
  const keys = (
    {
      bold: "B",
      italic: "I",
      code: "E",
      link: "K",
      ol: "Shift+7",
      ul: "Shift+8",
      quote: "Shift+.",
      task: "Shift+L",
    } as Record<string, string>
  )[action];
  if (!keys) return undefined;
  return mac
    ? [`${keys.includes("Shift") ? "⇧" : ""}⌘${keys.replace("Shift+", "")}`, `Meta+${keys}`]
    : [`Ctrl+${keys}`, `Control+${keys}`];
}
