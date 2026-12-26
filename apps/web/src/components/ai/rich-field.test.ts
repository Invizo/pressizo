import { describe, expect, it } from "vitest";
import type { BodyEditorHandle } from "../posts/rich-editor";
import { richField } from "./rich-field";

function fake(initial: { text: string; start: number; end: number }) {
  const state = { ...initial };
  const calls: string[] = [];
  const handle: BodyEditorHandle = {
    getSelectedText: () => state.text.slice(state.start, state.end),
    replaceSelection: (md) => {
      calls.push(`selection:${md}`);
    },
    replaceAll: (md) => {
      calls.push(`all:${md}`);
    },
    snapshot: () => ({ ...state }),
    focus: () => {},
  };
  return { handle, state, calls };
}

const target = (scope: "selection" | "whole" | "insert", start: number, end: number, text = "") => ({
  scope,
  start,
  end,
  text,
});

describe("rich editor field for the AI panel", () => {
  it("reads the text and the selection from the editor", () => {
    const f = fake({ text: "Hello there", start: 6, end: 11 });
    expect(richField(() => f.handle).read()).toEqual({ value: "Hello there", start: 6, end: 11 });
  });

  it("replaces only the selection when the document and selection are as they were read", () => {
    const f = fake({ text: "Hello there", start: 6, end: 11 });
    const field = richField(() => f.handle);
    const snap = field.read();
    expect(field.apply(snap, target("selection", 6, 11, "there"), "friend")).toBe(true);
    expect(f.calls).toEqual(["selection:friend"]);
  });

  it("inserts at the cursor for a draft", () => {
    const f = fake({ text: "Hello", start: 5, end: 5 });
    const field = richField(() => f.handle);
    expect(field.apply(field.read(), target("insert", 5, 5), " world")).toBe(true);
    expect(f.calls).toEqual(["selection: world"]);
  });

  it("replaces the whole body when nothing was selected", () => {
    const f = fake({ text: "Hello there", start: 0, end: 0 });
    const field = richField(() => f.handle);
    expect(field.apply(field.read(), target("whole", 0, 11, "Hello there"), "Hi")).toBe(true);
    expect(f.calls).toEqual(["all:Hi"]);
  });

  it("refuses and changes nothing when the text changed since it was read", () => {
    const f = fake({ text: "Hello there", start: 6, end: 11 });
    const field = richField(() => f.handle);
    const snap = field.read();
    f.state.text = "Hello there!";
    expect(field.apply(snap, target("selection", 6, 11, "there"), "friend")).toBe(false);
    expect(f.calls).toEqual([]);
  });

  it("refuses when the selection moved since it was read", () => {
    const f = fake({ text: "Hello there", start: 6, end: 11 });
    const field = richField(() => f.handle);
    const snap = field.read();
    f.state.start = 0;
    expect(field.apply(snap, target("selection", 6, 11, "there"), "friend")).toBe(false);
    expect(f.calls).toEqual([]);
  });

  it("refuses when the editor is not there", () => {
    const field = richField(() => null);
    expect(field.read()).toEqual({ value: "", start: 0, end: 0 });
    expect(field.apply({ value: "", start: 0, end: 0 }, target("insert", 0, 0), "x")).toBe(false);
  });
});
