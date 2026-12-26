/**
 * What the buttons and keys of the social post editor do to the text. A post is plain text on every network, so a
 * list is the characters people see in the post ("• " or "1. "), never markup that would be lost.
 */
export type Snap = { text: string; start: number; end: number };
export type ListKind = "bullet" | "number";

const MARK = /^(?:• |(\d{1,3})\. )/;

export function lineBounds(text: string, s: number, e: number) {
  const from = text.lastIndexOf("\n", s - 1) + 1;
  const nl = text.indexOf("\n", e);
  return { from, to: nl === -1 ? text.length : nl };
}

/** Puts list marks on the lines the selection touches; takes them off when every line already has that kind. */
export function toggleList(text: string, s: number, e: number, kind: ListKind): Snap {
  const { from, to } = lineBounds(text, s, e);
  const lines = text.slice(from, to).split("\n");
  const has = (line: string) => {
    const m = MARK.exec(line);
    return !!m && (kind === "number" ? m[1] !== undefined : m[1] === undefined);
  };
  const off = lines.every(has);
  const out = lines
    .map((line, i) => {
      const bare = line.replace(MARK, "");
      return off ? bare : (kind === "bullet" ? "• " : `${i + 1}. `) + bare;
    })
    .join("\n");
  const end = from + out.length;
  return { text: text.slice(0, from) + out + text.slice(to), start: s === e ? end : from, end };
}

/** Enter inside a list: a new item, or the end of the list when the item is empty. null outside a list. */
export function continueList(text: string, caret: number): Snap | null {
  const { from, to } = lineBounds(text, caret, caret);
  const line = text.slice(from, to);
  const m = MARK.exec(line);
  if (!m || caret < from + m[0].length) return null;
  if (line === m[0]) return { text: text.slice(0, from) + text.slice(to), start: from, end: from };
  return insertText(text, caret, caret, `\n${m[1] === undefined ? "• " : `${Number(m[1]) + 1}. `}`);
}

export function insertText(text: string, s: number, e: number, added: string): Snap {
  const caret = s + added.length;
  return { text: text.slice(0, s) + added + text.slice(e), start: caret, end: caret };
}

/** Undo steps of one text. Kept here because the browser's own undo forgets changes a button or a paste made. */
export type History = { past: Snap[]; now: Snap; future: Snap[]; typedAt: number | null };

const MAX_STEPS = 200;
const TYPING_PAUSE_MS = 1000;

export const startHistory = (now: Snap): History => ({ past: [], now, future: [], typedAt: null });
export const canUndo = (h: History) => h.past.length > 0;
export const canRedo = (h: History) => h.future.length > 0;

/** Adds a change. Single characters typed without a pause join the step before them. */
export function record(h: History, next: Snap, time: number): History {
  const typed = Math.abs(next.text.length - h.now.text.length) === 1;
  const joins = typed && h.typedAt !== null && time - h.typedAt < TYPING_PAUSE_MS;
  return {
    past: joins ? h.past : [...h.past, h.now].slice(-MAX_STEPS),
    now: next,
    future: [],
    typedAt: typed ? time : null,
  };
}

export function undo(h: History): History {
  const before = h.past.at(-1);
  return before ? { past: h.past.slice(0, -1), now: before, future: [h.now, ...h.future], typedAt: null } : h;
}

export function redo(h: History): History {
  const [after, ...rest] = h.future;
  return after ? { past: [...h.past, h.now], now: after, future: rest, typedAt: null } : h;
}
