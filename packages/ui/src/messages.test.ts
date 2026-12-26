import { describe, expect, it } from "vitest";
import { messages } from "./messages";

function leaves(value: unknown, path = "messages"): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function") {
    const out = (value as (...a: string[]) => unknown)("Posts", "Reason", "Permission", "7.4", "Team");
    return leaves(out, `${path}()`);
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
  }
  return [];
}

const all = leaves(messages);

describe("message catalogue", () => {
  it("has messages", () => {
    expect(all.length).toBeGreaterThan(25);
  });

  it("is plain text: no em dash, no en dash, no emoji, no empty strings", () => {
    for (const [path, text] of all) {
      expect(text.length, path).toBeGreaterThan(0);
      expect(text, path).not.toMatch(/[\u2013\u2014]/);
      expect(text, path).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it("never uses a vague button label", () => {
    const vague = /^(submit|ok|okay|click here|learn more|get started|try now|explore|discover|go)$/i;
    for (const [path, text] of all) {
      if (path.startsWith("messages.actions")) expect(text, path).not.toMatch(vague);
    }
  });

  it("offers Try again on a failed load and names what failed", () => {
    expect(messages.actions.retry).toBe("Try again");
    expect(messages.states.loadFailed("posts")).toBe("The posts could not be loaded.");
  });

  it("gives a next step when no reason is known", () => {
    expect(messages.states.loadFailedNoReason).toMatch(/try again/i);
  });

  it("says what is loading", () => {
    expect(messages.states.loading("posts")).toBe("Loading posts");
  });
});
