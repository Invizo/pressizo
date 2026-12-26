import { describe, expect, it } from "vitest";
import {
  AI_ACTIONS,
  FIXED_INSTRUCTION,
  FOLLOW_UP_NOTE,
  NO_TEXT_NOTE,
  PLAN_ACTIONS,
  PLAN_INSTRUCTION,
  composeRequest,
} from "./instructions";

describe("composeRequest", () => {
  it("starts from the fixed instruction for each action", () => {
    for (const action of AI_ACTIONS) {
      expect(composeRequest({ action, text: "Hello" }).instruction).toBe(FIXED_INSTRUCTION[action]);
    }
  });

  it("adds the length limit and the person's own instruction, in that order, and trims", () => {
    const sent = composeRequest({
      action: "shorten",
      text: "  A long description.  ",
      instruction: " Keep the date ",
      maxChars: 160,
    });
    expect(sent.text).toBe("A long description.");
    expect(sent.instruction).toBe(
      `${FIXED_INSTRUCTION.shorten}\n\nThe result must be at most 160 characters long.\n\nThe person's instruction: Keep the date`,
    );
  });

  it("says so when a draft starts from nothing", () => {
    expect(composeRequest({ action: "draft", instruction: "Announce the editor" }).text).toBe(NO_TEXT_NOTE);
  });

  it("writes a post from an idea with a writing skill, then the length, the skill and the person's own words", () => {
    for (const action of PLAN_ACTIONS) {
      const sent = composeRequest({
        action,
        text: "Count stock before a sale",
        skill: " Short sentences. ",
        instruction: "Mention labels",
        maxChars: 280,
      });
      expect(sent.text).toBe("Count stock before a sale");
      expect(sent.instruction).toBe(
        [
          PLAN_INSTRUCTION[action],
          "The result must be at most 280 characters long.",
          "Follow this writing skill:\nShort sentences.",
          "The person's instruction: Mention labels",
        ].join("\n\n"),
      );
    }
  });

  it("carries a chat: the text first, then each answer with what was asked next", () => {
    const first = composeRequest({ action: "rewrite", text: " Hello " });
    expect(first.messages).toEqual([{ role: "user", text: "Hello" }]);
    expect(first.instruction).not.toContain(FOLLOW_UP_NOTE);
    const sent = composeRequest({
      action: "rewrite",
      text: "Hello",
      instruction: "Warmer",
      turns: [{ answer: "Hi!", ask: "Shorter" }],
    });
    expect(sent.instruction).toBe(
      `${FIXED_INSTRUCTION.rewrite}\n\n${FOLLOW_UP_NOTE}\n\nThe person's instruction: Warmer`,
    );
    expect(sent.messages).toEqual([
      { role: "user", text: "Hello" },
      { role: "assistant", text: "Hi!" },
      { role: "user", text: "Shorter" },
    ]);
  });

  it("holds no em dash", () => {
    const all = [
      ...Object.values(FIXED_INSTRUCTION),
      ...Object.values(PLAN_INSTRUCTION),
      NO_TEXT_NOTE,
      FOLLOW_UP_NOTE,
    ];
    expect(all.join("")).not.toContain("\u2014");
  });
});
