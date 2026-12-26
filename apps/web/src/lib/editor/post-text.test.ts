import { describe, expect, it } from "vitest";
import {
  canRedo,
  canUndo,
  continueList,
  insertText,
  record,
  redo,
  startHistory,
  toggleList,
  undo,
} from "./post-text";

describe("lists in post text", () => {
  it("marks every line the selection touches, and takes the marks off again", () => {
    const on = toggleList("Tips\ncount\nlabel", 5, 13, "bullet");
    expect(on.text).toBe("Tips\n• count\n• label");
    expect(on.text.slice(on.start, on.end)).toBe("• count\n• label");
    expect(toggleList(on.text, on.start, on.end, "bullet").text).toBe("Tips\ncount\nlabel");
  });

  it("numbers lines, and turns a bulleted list into a numbered one", () => {
    expect(toggleList("a\nb\nc", 0, 5, "number").text).toBe("1. a\n2. b\n3. c");
    expect(toggleList("• a\n• b", 0, 7, "number").text).toBe("1. a\n2. b");
    expect(toggleList("1. a\n2. b", 0, 9, "bullet").text).toBe("• a\n• b");
  });

  it("starts a list on an empty line with the caret after the mark", () => {
    expect(toggleList("", 0, 0, "bullet")).toEqual({ text: "• ", start: 2, end: 2 });
    expect(toggleList("Hello\n", 6, 6, "number")).toEqual({ text: "Hello\n1. ", start: 9, end: 9 });
  });

  it("Enter adds the next item, and ends the list on an empty item", () => {
    expect(continueList("• count", 7)).toEqual({ text: "• count\n• ", start: 10, end: 10 });
    expect(continueList("9. nine", 7)).toEqual({ text: "9. nine\n10. ", start: 12, end: 12 });
    expect(continueList("• count\n• ", 10)).toEqual({ text: "• count\n", start: 8, end: 8 });
    expect(continueList("• count", 1)).toBeNull();
    expect(continueList("plain", 5)).toBeNull();
  });

  it("puts text at the selection", () => {
    expect(insertText("Hello world", 6, 11, "there")).toEqual({ text: "Hello there", start: 11, end: 11 });
  });
});

describe("undo in post text", () => {
  const at = (text: string) => ({ text, start: text.length, end: text.length });

  it("goes back and forward one step at a time", () => {
    let h = startHistory(at(""));
    h = record(h, at("First text"), 0);
    h = record(h, at("Second text"), 5000);
    expect(canUndo(h)).toBe(true);
    h = undo(h);
    expect(h.now.text).toBe("First text");
    h = undo(h);
    expect(h.now.text).toBe("");
    expect(canUndo(h)).toBe(false);
    expect(undo(h)).toBe(h);
    h = redo(redo(h));
    expect(h.now.text).toBe("Second text");
    expect(canRedo(h)).toBe(false);
  });

  it("takes a run of typing back in one step, and a pause starts a new step", () => {
    let h = startHistory(at(""));
    h = record(h, at("a"), 100);
    h = record(h, at("ab"), 200);
    h = record(h, at("abc"), 300);
    h = record(h, at("abcd"), 5000);
    expect(undo(h).now.text).toBe("abc");
    expect(undo(undo(h)).now.text).toBe("");
  });

  it("drops what could be redone once something new is written", () => {
    let h = record(startHistory(at("")), at("One text"), 0);
    h = record(undo(h), at("Another"), 9000);
    expect(canRedo(h)).toBe(false);
    expect(undo(h).now.text).toBe("");
  });
});
