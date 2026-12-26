import { describe, expect, it } from "vitest";
import { diffLines, diffStats } from "./diff";

describe("diffLines", () => {
  it("marks a changed line as one removal and one addition and keeps the rest", () => {
    const d = diffLines("a\nb\nc", "a\nB\nc");
    expect(d).toEqual([
      { kind: "same", text: "a" },
      { kind: "remove", text: "b" },
      { kind: "add", text: "B" },
      { kind: "same", text: "c" },
    ]);
  });
  it("handles inserted and deleted lines in the middle", () => {
    const d = diffLines("1\n2\n3\n4", "1\n3\n3.5\n4");
    expect(diffStats(d)).toEqual({ added: 1, removed: 1 });
    expect(d.filter((l) => l.kind === "same").map((l) => l.text)).toEqual(["1", "3", "4"]);
  });
  it("finds nothing when the texts are equal, and everything when one is empty", () => {
    expect(diffStats(diffLines("x\ny", "x\ny"))).toEqual({ added: 0, removed: 0 });
    expect(diffStats(diffLines("", "x\ny"))).toEqual({ added: 2, removed: 0 });
    expect(diffStats(diffLines("x\ny", ""))).toEqual({ added: 0, removed: 2 });
  });
  it("treats Windows line endings like Unix ones", () => {
    expect(diffStats(diffLines("a\r\nb", "a\nb"))).toEqual({ added: 0, removed: 0 });
  });
  it("does not blow up on a very large change", () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n");
    expect(diffStats(diffLines(a, b))).toEqual({ added: 3000, removed: 3000 });
  });
});
