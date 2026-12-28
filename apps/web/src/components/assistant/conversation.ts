import type {
  AnswerLine,
  AttachmentView,
  ChangeView,
  ChatEntry,
  ChatView,
} from "@studio/core/assistant/types";

/** The chat on the screen: what the server has, and what arrives while an answer is written. */
export type Conversation = {
  chat: { id: string; title: string } | null;
  entries: ChatEntry[];
  /** An answer is being written here. */
  working: boolean;
  /** One is being written in another window. */
  elsewhere: boolean;
  next: ChatView["next"];
  error: string | null;
};

export const EMPTY: Conversation = {
  chat: null,
  entries: [],
  working: false,
  elsewhere: false,
  next: "write",
  error: null,
};

export const fromView = (view: ChatView): Conversation => ({
  chat: { id: view.id, title: view.title },
  entries: view.entries,
  working: false,
  elsewhere: view.busy,
  next: view.next,
  error: null,
});

const discardWaiting = (entries: ChatEntry[]): ChatEntry[] =>
  entries.map((e) =>
    e.kind === "changes"
      ? {
          ...e,
          changes: e.changes.map((c) =>
            c.status === "waiting" ? { ...c, status: "discarded" as const } : c,
          ),
        }
      : e,
  );

/** A message goes out, or the assistant goes on. A new message passes over changes that still wait. */
export const asked = (
  c: Conversation,
  message: { text: string; files: AttachmentView[] } | null,
): Conversation => ({
  ...c,
  entries:
    message === null
      ? c.entries
      : [
          ...discardWaiting(c.entries),
          { kind: "user", text: message.text, ...(message.files.length > 0 ? { files: message.files } : {}) },
        ],
  working: true,
  error: null,
});

/** One line of the answer. */
export function received(c: Conversation, line: AnswerLine): Conversation {
  const last = c.entries.at(-1);
  if ("chat" in line) return { ...c, chat: c.chat ?? line.chat };
  if ("text" in line)
    return {
      ...c,
      entries:
        last?.kind === "assistant" && !last.stopped
          ? [...c.entries.slice(0, -1), { ...last, text: last.text + line.text }]
          : [...c.entries, { kind: "assistant", text: line.text, stopped: false }],
    };
  if ("step" in line)
    return {
      ...c,
      entries:
        last?.kind === "steps"
          ? [...c.entries.slice(0, -1), { ...last, steps: [...last.steps, line.step] }]
          : [...c.entries, { kind: "steps", steps: [line.step] }],
    };
  if ("changes" in line) return { ...c, entries: [...c.entries, { kind: "changes", changes: line.changes }] };
  if ("done" in line) return { ...c, working: false, next: line.done };
  return brokeOff(c, line.message);
}

/** The answer ended before it was whole: stopped by the person (no message) or by a failure. */
export function brokeOff(c: Conversation, message: string | null): Conversation {
  const last = c.entries.at(-1);
  return {
    ...c,
    entries: last?.kind === "assistant" ? [...c.entries.slice(0, -1), { ...last, stopped: true }] : c.entries,
    working: false,
    next: "go_on",
    error: message,
  };
}

/** The server's word on some changes. */
export const decided = (
  c: Conversation,
  changes: readonly ChangeView[],
  next: ChatView["next"],
): Conversation => {
  const byId = new Map(changes.map((change) => [change.id, change]));
  return {
    ...c,
    next,
    entries: c.entries.map((e) =>
      e.kind === "changes" ? { ...e, changes: e.changes.map((x) => byId.get(x.id) ?? x) } : e,
    ),
  };
};

/** Whether the assistant should hear of the decisions now: all are made, and something was applied or failed. */
export function hasNews(c: Conversation): boolean {
  const last = c.entries.at(-1);
  return (
    c.next === "go_on" &&
    last?.kind === "changes" &&
    last.changes.some((x) => x.status === "done" || x.status === "failed")
  );
}

/** Whether to offer to go on. After a plain "no" there is nothing to go on with. */
export function mayGoOn(c: Conversation): boolean {
  if (c.working || c.elsewhere || c.next !== "go_on") return false;
  const last = c.entries.at(-1);
  return last?.kind !== "changes" || hasNews(c);
}

/** The same steps in a row, counted. */
export function countSteps(steps: readonly string[]): { step: string; times: number }[] {
  const out: { step: string; times: number }[] = [];
  for (const step of steps) {
    const same = out.find((s) => s.step === step);
    if (same) same.times += 1;
    else out.push({ step, times: 1 });
  }
  return out;
}
