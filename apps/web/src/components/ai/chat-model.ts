import type { AiProviderId } from "@studio/core/ai/catalogue";
import { composeRequest, type AiAction, type AiTurn } from "@studio/core/ai/instructions";

/**
 * The writing chat of one field, as plain data and pure functions, so the rules (nothing is sent before Send, an
 * answer touches only its own range) are tested without a browser.
 */

/** The field as it was when a button was pressed. start === end means nothing is selected. */
export type Snapshot = { value: string; start: number; end: number };

export type Target = { text: string; start: number; end: number; scope: "selection" | "whole" | "insert" };

/** What a button will work on: the selection, else the whole field; a draft sends no text and inserts. */
export function targetOf(snapshot: Snapshot, action: AiAction): Target {
  const { value, start, end } = snapshot;
  if (action === "draft") return { text: "", start, end, scope: "insert" };
  if (end > start) return { text: value.slice(start, end), start, end, scope: "selection" };
  return { text: value, start: 0, end: value.length, scope: "whole" };
}

/** One message of the person and the answer to it. */
export type Exchange = {
  /** Empty when Rewrite or Shorten was sent without a word of their own. */
  ask: string;
  answer: string;
  provider: AiProviderId;
  model: string;
  state: "writing" | "done" | "stopped" | "failed";
  /** Why it failed, in words for the person. */
  message?: string;
};

export type Chat = {
  action: AiAction;
  snapshot: Snapshot;
  exchanges: Exchange[];
  /** The message being typed. */
  ask: string;
  /** Why the last answer could not be put into the field. */
  note: string | null;
};

/** A closed chat is kept, so Escape loses nothing. */
export type Assist = { open: boolean; chat: Chat | null };

export type ChatEvent =
  | { type: "open"; action: AiAction; snapshot: Snapshot }
  | { type: "restart"; snapshot: Snapshot }
  | { type: "type"; ask: string }
  /** `again` puts the new answer in the place of the last one. */
  | { type: "send"; ask: string; provider: AiProviderId; model: string; again?: boolean }
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "stopped" }
  | { type: "failed"; message: string }
  | { type: "note"; note: string }
  | { type: "close" }
  | { type: "used" };

export const CLOSED: Assist = { open: false, chat: null };

const newChat = (action: AiAction, snapshot: Snapshot): Chat => ({
  action,
  snapshot,
  exchanges: [],
  ask: "",
  note: null,
});

export const isWriting = (chat: Chat): boolean => chat.exchanges.at(-1)?.state === "writing";

/** Whether a button opens the chat that is there: the same action on the same text. A draft sends no text. */
export function continues(chat: Chat | null, action: AiAction, snapshot: Snapshot): boolean {
  if (chat?.action !== action) return false;
  if (action === "draft") return true;
  const then = targetOf(chat.snapshot, action);
  const now = targetOf(snapshot, action);
  return chat.snapshot.value === snapshot.value && then.start === now.start && then.end === now.end;
}

const withAnswer = (exchanges: Exchange[]) =>
  exchanges.filter((e) => e.state !== "writing" && e.answer.trim() !== "");

export const withoutLast = (chat: Chat): Chat => ({ ...chat, exchanges: chat.exchanges.slice(0, -1) });

function changeLast(state: Assist, change: (last: Exchange) => Partial<Exchange>): Assist {
  const last = state.chat?.exchanges.at(-1);
  if (!state.chat || last?.state !== "writing") return state;
  const exchanges = [...state.chat.exchanges.slice(0, -1), { ...last, ...change(last) }];
  return { ...state, chat: { ...state.chat, exchanges } };
}

export function reduce(state: Assist, event: ChatEvent): Assist {
  const { chat } = state;
  switch (event.type) {
    case "open":
      return {
        open: true,
        chat:
          chat && continues(chat, event.action, event.snapshot)
            ? { ...chat, note: null }
            : newChat(event.action, event.snapshot),
      };
    case "restart":
      return chat ? { open: true, chat: newChat(chat.action, event.snapshot) } : state;
    case "type":
      return chat ? { ...state, chat: { ...chat, ask: event.ask } } : state;
    case "send": {
      if (!chat || isWriting(chat)) return state;
      const before = event.again ? withoutLast(chat) : chat;
      if (!canSend(before, event.ask)) return state;
      const { provider, model } = event;
      const next: Exchange = { ask: event.ask.trim(), answer: "", provider, model, state: "writing" };
      const exchanges = [...withAnswer(before.exchanges), next];
      return { ...state, chat: { ...chat, exchanges, ask: event.again ? chat.ask : "", note: null } };
    }
    case "text":
      return changeLast(state, (last) => ({ answer: last.answer + event.text }));
    case "done":
      return changeLast(state, () => ({ state: "done" }));
    case "stopped":
      return changeLast(state, () => ({ state: "stopped" }));
    case "failed":
      return changeLast(state, () => ({ state: "failed", message: event.message }));
    case "note":
      return chat ? { ...state, chat: { ...chat, note: event.note } } : state;
    case "close":
      return { ...changeLast(state, () => ({ state: "stopped" })), open: false };
    case "used":
      return CLOSED;
  }
}

/** Whether the next message changes an answer that is there. */
export const isFollowUp = (chat: Chat): boolean => withAnswer(chat.exchanges).length > 0;

/** Send needs something to send: words for a draft and for every later message, text for Rewrite and Shorten. */
export function canSend(chat: Chat, ask: string): boolean {
  if (chat.action === "draft" || isFollowUp(chat)) return ask.trim().length > 0;
  return targetOf(chat.snapshot, chat.action).text.trim().length > 0;
}

/** What goes out when `ask` is the next message: `body` for the call, `shown` for the person. */
export function requestFor(chat: Chat, ask: string, maxChars?: number) {
  const past = withAnswer(chat.exchanges);
  const [first = "", ...later] = [...past.map((e) => e.ask), ask.trim()];
  const turns: AiTurn[] = later.map((next, i) => ({ answer: past[i]!.answer, ask: next }));
  const body = {
    action: chat.action,
    instruction: first || undefined,
    text: targetOf(chat.snapshot, chat.action).text || undefined,
    maxChars: chat.action === "shorten" ? maxChars : undefined,
    turns: turns.length > 0 ? turns : undefined,
  };
  return { body, shown: composeRequest(body) };
}

/**
 * The field's new text with the answer in it, or null when the field is no longer exactly what the answer was made
 * from (an edit elsewhere would move the range). Only the target range is replaced.
 */
export function applySuggestion(
  current: string,
  snapshot: Snapshot,
  target: Target,
  suggestion: string,
): string | null {
  if (current !== snapshot.value) return null;
  return current.slice(0, target.start) + suggestion + current.slice(target.end);
}
