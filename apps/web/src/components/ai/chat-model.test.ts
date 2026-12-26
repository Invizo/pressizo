import { describe, expect, it } from "vitest";
import type { AiAction } from "@studio/core/ai/instructions";
import {
  CLOSED,
  applySuggestion,
  canSend,
  reduce,
  requestFor,
  targetOf,
  type Assist,
  type ChatEvent,
  type Snapshot,
} from "./chat-model";

const snap = (value: string, start = 0, end = 0): Snapshot => ({ value, start, end });

describe("targetOf", () => {
  it("uses the selection when there is one", () => {
    expect(targetOf(snap("Hello brave world", 6, 11), "rewrite")).toEqual({
      text: "brave",
      start: 6,
      end: 11,
      scope: "selection",
    });
  });
  it("uses the whole field when nothing is selected", () => {
    expect(targetOf(snap("Hello", 2, 2), "shorten")).toEqual({
      text: "Hello",
      start: 0,
      end: 5,
      scope: "whole",
    });
  });
  it("sends no text for a draft and inserts at the cursor or over the selection", () => {
    expect(targetOf(snap("Hello", 2, 2), "draft")).toEqual({ text: "", start: 2, end: 2, scope: "insert" });
    expect(targetOf(snap("Hello", 1, 3), "draft")).toMatchObject({ text: "", start: 1, end: 3 });
  });
});

const model = { provider: "deepseek", model: "mock-model" } as const;
const open = (action: AiAction, snapshot: Snapshot) => reduce(CLOSED, { type: "open", action, snapshot });
const run = (state: Assist, ...events: ChatEvent[]) => events.reduce(reduce, state);
const answered = (text: string): ChatEvent[] => [{ type: "text", text }, { type: "done" }];
const last = (state: Assist) => state.chat?.exchanges.at(-1);

describe("the chat", () => {
  const rewrite = open("rewrite", snap("Hello"));

  it("sends nothing by opening or typing", () => {
    expect(rewrite).toMatchObject({ open: true, chat: { action: "rewrite", exchanges: [] } });
    expect(run(rewrite, { type: "type", ask: "Warmer" }).chat).toMatchObject({
      ask: "Warmer",
      exchanges: [],
    });
  });

  it("sends only when there is something to send", () => {
    expect(reduce(CLOSED, { type: "send", ask: "x", ...model })).toBe(CLOSED);
    expect(last(run(rewrite, { type: "send", ask: "", ...model }))).toMatchObject({ state: "writing" });
    const empty = open("rewrite", snap("   "));
    expect(reduce(empty, { type: "send", ask: "Warmer", ...model })).toBe(empty);
    const draft = open("draft", snap(""));
    expect(reduce(draft, { type: "send", ask: " ", ...model })).toBe(draft);
    expect(last(run(draft, { type: "send", ask: " About tea ", ...model }))).toMatchObject({
      ask: "About tea",
    });
  });

  it("grows the answer piece by piece and empties the message field", () => {
    const writing = run(
      rewrite,
      { type: "type", ask: "Warmer" },
      { type: "send", ask: "Warmer", ...model },
      { type: "text", text: "Hi " },
      { type: "text", text: "there" },
    );
    expect(writing.chat?.ask).toBe("");
    expect(last(writing)).toMatchObject({ answer: "Hi there", state: "writing", model: "mock-model" });
    expect(last(reduce(writing, { type: "done" }))?.state).toBe("done");
  });

  it("takes no second message while an answer is written, and no text after the end", () => {
    const writing = run(rewrite, { type: "send", ask: "", ...model });
    expect(reduce(writing, { type: "send", ask: "More", ...model })).toBe(writing);
    const done = run(writing, ...answered("Hi"));
    expect(reduce(done, { type: "text", text: " late" })).toBe(done);
  });

  it("keeps what was written when it is stopped or breaks off", () => {
    const partly = run(rewrite, { type: "send", ask: "", ...model }, { type: "text", text: "Hi" });
    expect(last(reduce(partly, { type: "stopped" }))).toMatchObject({ answer: "Hi", state: "stopped" });
    expect(last(reduce(partly, { type: "failed", message: "Broke off" }))).toMatchObject({
      answer: "Hi",
      state: "failed",
      message: "Broke off",
    });
  });

  it("tries again in the place of the failed answer, and keeps what is being typed", () => {
    const failed = run(
      rewrite,
      { type: "send", ask: "Warmer", ...model },
      { type: "failed", message: "Unreachable" },
      { type: "type", ask: "Next idea" },
      { type: "send", ask: "Warmer", ...model, again: true },
    );
    expect(failed.chat?.exchanges).toHaveLength(1);
    expect(last(failed)).toMatchObject({ ask: "Warmer", state: "writing" });
    expect(failed.chat?.ask).toBe("Next idea");
  });

  it("drops a message without an answer when the next one is sent", () => {
    const state = run(
      open("draft", snap("")),
      { type: "send", ask: "Tea", ...model },
      { type: "stopped" },
      { type: "send", ask: "Coffee", ...model },
    );
    expect(state.chat?.exchanges.map((e) => e.ask)).toEqual(["Coffee"]);
  });

  it("is still there after Close, and stops writing", () => {
    const closed = run(
      rewrite,
      { type: "send", ask: "", ...model },
      { type: "text", text: "Hi" },
      { type: "close" },
    );
    expect(closed.open).toBe(false);
    const again = reduce(closed, { type: "open", action: "rewrite", snapshot: snap("Hello") });
    expect(again.open).toBe(true);
    expect(last(again)).toMatchObject({ answer: "Hi", state: "stopped" });
  });

  it("starts a new one for another button, another selection or a changed text", () => {
    const chat = run(rewrite, { type: "send", ask: "", ...model }, ...answered("Hi"));
    const opened = (action: AiAction, snapshot: Snapshot) =>
      reduce(chat, { type: "open", action, snapshot }).chat?.exchanges.length;
    expect(opened("rewrite", snap("Hello", 3, 3))).toBe(1);
    expect(opened("shorten", snap("Hello"))).toBe(0);
    expect(opened("rewrite", snap("Hello", 0, 2))).toBe(0);
    expect(opened("rewrite", snap("Hello there"))).toBe(0);
  });

  it("continues a draft wherever the cursor is, since it sends no text", () => {
    const chat = run(open("draft", snap("")), { type: "send", ask: "Tea", ...model }, ...answered("Tea is"));
    expect(
      reduce(chat, { type: "open", action: "draft", snapshot: snap("New", 3, 3) }).chat?.exchanges,
    ).toHaveLength(1);
    expect(reduce(chat, { type: "restart", snapshot: snap("New") }).chat).toMatchObject({
      action: "draft",
      exchanges: [],
      snapshot: snap("New"),
    });
  });

  it("is gone once an answer was used", () => {
    const chat = run(rewrite, { type: "send", ask: "", ...model }, ...answered("Hi"));
    expect(reduce(chat, { type: "used" })).toBe(CLOSED);
  });
});

describe("requestFor", () => {
  const chatOf = (state: Assist) => state.chat!;

  it("shows the same instruction and text that the call carries", () => {
    const chat = chatOf(open("shorten", snap("A long description of the post.")));
    const { body, shown } = requestFor(chat, " Keep the date ", 160);
    expect(body).toEqual({
      action: "shorten",
      instruction: "Keep the date",
      text: "A long description of the post.",
      maxChars: 160,
      turns: undefined,
    });
    expect(shown.text).toBe("A long description of the post.");
    expect(shown.instruction).toContain("at most 160 characters");
    expect(shown.instruction).toContain("The person's instruction: Keep the date");
  });

  it("sends no limit for a rewrite and no text for a draft", () => {
    expect(requestFor(chatOf(open("rewrite", snap("x"))), "", 160).body.maxChars).toBeUndefined();
    expect(requestFor(chatOf(open("draft", snap("existing"))), "Write").body.text).toBeUndefined();
  });

  it("sends the chat so far with a later message: each answer with what was asked next", () => {
    const chat = chatOf(
      run(
        open("rewrite", snap("Hello")),
        { type: "send", ask: "", ...model },
        ...answered("Hi"),
        { type: "send", ask: "Warmer", ...model },
        ...answered("Hi, friend"),
      ),
    );
    const { body, shown } = requestFor(chat, "Shorter");
    expect(body.instruction).toBeUndefined();
    expect(body.turns).toEqual([
      { answer: "Hi", ask: "Warmer" },
      { answer: "Hi, friend", ask: "Shorter" },
    ]);
    expect(shown.messages.map((m) => m.text)).toEqual(["Hello", "Hi", "Warmer", "Hi, friend", "Shorter"]);
  });

  it("a later message needs words", () => {
    const chat = chatOf(
      run(open("rewrite", snap("x")), { type: "send", ask: "", ...model }, ...answered("y")),
    );
    expect(canSend(chat, "")).toBe(false);
    expect(canSend(chat, "Shorter")).toBe(true);
  });
});

describe("applySuggestion replaces only its own range", () => {
  const value = "First paragraph. Second paragraph. Third paragraph.";
  const snapshot = snap(value, 17, 34);
  const target = targetOf(snapshot, "rewrite");

  it("changes the selected text and nothing else", () => {
    expect(applySuggestion(value, snapshot, target, "Middle.")).toBe(
      "First paragraph. Middle. Third paragraph.",
    );
  });
  it("replaces the whole field when nothing was selected", () => {
    const s = snap("Hello", 0, 0);
    expect(applySuggestion("Hello", s, targetOf(s, "rewrite"), "Hi")).toBe("Hi");
  });
  it("refuses when the selected range was edited meanwhile", () => {
    expect(
      applySuggestion(
        "First paragraph. Second paragraph, edited. Third paragraph.",
        snapshot,
        target,
        "Middle.",
      ),
    ).toBeNull();
  });
  it("refuses when the field changed anywhere, since the range would have moved", () => {
    expect(applySuggestion("X" + value, snapshot, target, "Middle.")).toBeNull();
  });
  it("refuses a whole-field replace after the field changed length", () => {
    const s = snap("Hello", 0, 0);
    expect(applySuggestion("Hello there", s, targetOf(s, "rewrite"), "Hi")).toBeNull();
  });
  it("inserts a draft at the cursor", () => {
    const s = snap("Start end", 5, 5);
    expect(applySuggestion("Start end", s, targetOf(s, "draft"), "middle ")).toBe("Startmiddle  end");
  });
});
