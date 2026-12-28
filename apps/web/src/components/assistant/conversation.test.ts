import type { AnswerLine, ChangeView, ChatView } from "@studio/core/assistant/types";
import { describe, expect, it } from "vitest";
import {
  asked,
  brokeOff,
  countSteps,
  decided,
  EMPTY,
  fromView,
  hasNews,
  mayGoOn,
  received,
  type Conversation,
} from "./conversation";

const change = (id: string, status: ChangeView["status"] = "waiting"): ChangeView => ({
  id,
  status,
  message: null,
  title: "Save an idea",
  item: null,
  link: null,
  fields: [],
  public: false,
  destructive: false,
});
const hear = (c: Conversation, ...lines: AnswerLine[]) => lines.reduce(received, c);
const waiting = hear(
  asked(EMPTY, { text: "Two ideas", files: [] }),
  { chat: { id: "c1", title: "Two ideas" } },
  { changes: [change("a"), change("b")] },
  { done: "decide" },
);

describe("the chat on the screen", () => {
  it("joins the pieces of one text and starts anew after a step", () => {
    const c = hear(
      asked(EMPTY, { text: "What is new?", files: [] }),
      { chat: { id: "c1", title: "What is new?" } },
      { text: "I am " },
      { text: "looking." },
      { step: "List blog posts" },
      { step: "Read a blog post" },
      { text: "Nothing." },
      { done: "write" },
    );
    expect(c.chat).toEqual({ id: "c1", title: "What is new?" });
    expect(c.entries).toEqual([
      { kind: "user", text: "What is new?" },
      { kind: "assistant", text: "I am looking.", stopped: false },
      { kind: "steps", steps: ["List blog posts", "Read a blog post"] },
      { kind: "assistant", text: "Nothing.", stopped: false },
    ]);
    expect([c.working, c.next]).toEqual([false, "write"]);
  });

  it("keeps a renamed chat's name when the assistant goes on", () => {
    const c = received(
      { ...waiting, chat: { id: "c1", title: "Mine" } },
      { chat: { id: "c1", title: "Old" } },
    );
    expect(c.chat?.title).toBe("Mine");
  });

  it("marks a text that was cut off, and offers to go on", () => {
    const cut = brokeOff(hear(asked(EMPTY, { text: "Hi", files: [] }), { text: "Half" }), null);
    expect(cut.entries.at(-1)).toEqual({ kind: "assistant", text: "Half", stopped: true });
    expect([cut.error, mayGoOn(cut)]).toEqual([null, true]);
    const failed = received(asked(EMPTY, { text: "Hi", files: [] }), { error: "busy", message: "Too busy." });
    expect([failed.error, failed.working]).toEqual(["Too busy.", false]);
  });

  it("passes over waiting changes when the person writes something else", () => {
    const c = asked(waiting, { text: "Never mind", files: [] });
    const card = c.entries.find((e) => e.kind === "changes")!;
    expect(card.kind === "changes" && card.changes.map((x) => x.status)).toEqual(["discarded", "discarded"]);
  });

  it("goes on by itself once all is decided, but not after a plain no", () => {
    const one = decided(waiting, [change("a", "discarded")], "decide");
    expect(hasNews(one)).toBe(false);
    expect(hasNews(decided(one, [change("b", "done")], "go_on"))).toBe(true);
    const no = decided(one, [change("b", "discarded")], "go_on");
    expect([hasNews(no), mayGoOn(no)]).toEqual([false, false]);
  });

  it("shows a stored chat, also one that is being answered elsewhere", () => {
    const view: ChatView = { id: "c1", title: "Hi", busy: true, entries: [], next: "go_on" };
    const c = fromView(view);
    expect([c.elsewhere, mayGoOn(c)]).toEqual([true, false]);
  });

  it("counts equal steps", () => {
    expect(countSteps(["Read", "List", "Read"])).toEqual([
      { step: "Read", times: 2 },
      { step: "List", times: 1 },
    ]);
  });
});
