import { describe, expect, it } from "vitest";
import { ASSISTANT_LIMITS, type StoredMessage } from "@studio/core/assistant/types";
import type { AgentMessage } from "@studio/core/ai/provider";
import { messagesFor } from "./instructions";

const by = { provider: "anthropic", model: "m" } as const;
const said = (text: string): StoredMessage => ({
  role: "user",
  text,
  page: null,
  at: "2026-12-31T10:00:00.000Z",
});
let ids = 0;
/** A question to the Studio and what came back. */
const looked = (name: string, ...texts: string[]): StoredMessage[] => {
  const calls = texts.map(() => ({ id: `c${++ids}`, name, input: "{}" }));
  return [
    { role: "assistant", text: "", calls, raw: [{ type: "thinking", signature: "s" }, ...calls], ...by },
    { role: "results", results: calls.map((c, i) => ({ id: c.id, name, text: texts[i]!, failed: false })) },
  ];
};
const answered = (text: string): StoredMessage => ({
  role: "assistant",
  text,
  calls: [],
  raw: [{ type: "text", text }],
  ...by,
});
const sent = (stored: StoredMessage[]) => messagesFor(stored, [], { ...by, timeZone: "UTC" });
const sizeOf = (messages: AgentMessage[]) => JSON.stringify(messages).length;
const post = (id: number, chars = 50_000) => `{"id":"post-${id}","body":"${"x".repeat(chars)}"}`;
const round = (id: number) => [
  said(`Read post ${id}`),
  ...looked("get_post", post(id)),
  answered(`Read ${id}`),
];

describe("a long chat", () => {
  it("goes to the model unchanged while it is short enough", () => {
    const messages = sent([...round(1), ...round(2)]);
    expect(messages.map((m) => m.role)).toEqual([
      ...["user", "assistant", "results", "assistant"],
      ...["user", "assistant", "results", "assistant"],
    ]);
    expect(messages[1]).toHaveProperty("raw");
  });

  it("never gets too big for the model, and keeps every message of the person", () => {
    const stored: StoredMessage[] = [];
    for (let i = 1; i <= 40; i++) {
      stored.push(...round(i));
      expect(sizeOf(sent(stored))).toBeLessThan(ASSISTANT_LIMITS.sentChars * 1.1);
    }
    const all = JSON.stringify(sent([...stored, said("And now?")]));
    for (let i = 1; i <= 40; i++) expect(all).toContain(`Read post ${i}`);
    expect(all).toContain("post-1");
    expect(all).toContain("Read it again before you use it.");
  });

  it("begins the same from one question to the next, and has no thinking from before the cut", () => {
    const stored = [1, 2, 3, 4].flatMap(round);
    const before = sent(stored);
    const after = sent([...stored, ...round(5)]);
    expect(after.slice(0, before.length)).toEqual(before);
    const cutAt = before.findLastIndex((m) => m.role === "user" && m.text.startsWith("[Results"));
    expect(cutAt).toBeGreaterThan(0);
    expect(before.slice(0, cutAt).some((m) => m.role === "results" || "raw" in m)).toBe(false);
  });

  it("keeps the last request and the newest results whole within one long answer", () => {
    const request = `Compare them. ${"r".repeat(30_000)} END`;
    const stored = [said(request), ...[1, 2, 3, 4].flatMap((i) => looked("get_post", post(i)))];
    const messages = sent(stored);
    expect(messages[0]).toMatchObject({ role: "user", text: expect.stringContaining(request) });
    expect(messages.at(-1)).toMatchObject({ text: expect.stringContaining(post(4)) });
    expect(JSON.stringify(messages)).not.toContain(post(1));
  });

  it("cuts what was read in one step when it is too much together", () => {
    const messages = sent([said("Read all"), ...looked("get_post", ...[1, 2, 3, 4, 5].map((i) => post(i)))]);
    expect(sizeOf(messages)).toBeLessThan(ASSISTANT_LIMITS.shortenedChars * 1.2);
    const last = JSON.stringify(messages.at(-1));
    expect(last).toContain("x".repeat(50_000));
    expect(last).toContain("Too much at once");
  });

  it("leaves out the oldest messages only when shorter ones are not enough", () => {
    const stored = Array.from({ length: 200 }, (_, i) => [
      said(`Question ${i}. ${"q".repeat(5_000)}`),
      answered(`Answer ${i}. ${"a".repeat(5_000)}`),
    ]).flat();
    const messages = sent([...stored, said("The last one")]);
    expect(sizeOf(messages)).toBeLessThan(ASSISTANT_LIMITS.sentChars * 1.1);
    expect(messages[0]).toMatchObject({
      role: "user",
      text: expect.stringContaining("The beginning of this chat is left out"),
    });
    expect(JSON.stringify(messages)).not.toContain("Question 0.");
    expect(messages.at(-1)).toMatchObject({ text: expect.stringContaining("The last one") });
  });
});
