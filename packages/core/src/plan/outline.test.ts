import { describe, expect, it } from "vitest";
import { ideaTitle, renderIdea } from "./idea-text";
import { parseIdeaList, parseOutline, splitOutline, withOutline } from "./outline";

const points = [
  { heading: "Why counts go wrong", note: "Say what a wrong count costs in a sale." },
  { heading: "Labels: small or large", note: "" },
];

describe("an outline from an answer", () => {
  it("reads headings with a note under each", () => {
    expect(
      parseOutline(
        "Here is the outline.\n\n## Why counts go wrong\nSay what a wrong count costs in a sale.\n\n## Labels: small or large",
      ),
    ).toEqual(points);
  });

  it("reads bullets under a heading as its note", () => {
    expect(parseOutline("## Count\n- shelves first\n- then the back room\n## Close")).toEqual([
      { heading: "Count", note: "shelves first then the back room" },
      { heading: "Close", note: "" },
    ]);
  });

  it("reads numbered, bulleted and bold lines, and an answer in a code fence", () => {
    const want = [
      { heading: "Count", note: "Shelves first." },
      { heading: "Close", note: "" },
    ];
    expect(parseOutline("1. Count: Shelves first.\n2. Close")).toEqual(want);
    expect(parseOutline("- **Count**: Shelves first.\n- **Close**")).toEqual(want);
    expect(parseOutline("**Count:** Shelves first.\n**Close**")).toEqual(want);
    expect(parseOutline("```markdown\n## Count\nShelves first.\n## Close\n```")).toEqual(want);
  });

  it("finds nothing in an answer without headings", () => {
    expect(parseOutline("I cannot help with that.")).toEqual([]);
    expect(parseOutline("")).toEqual([]);
  });
});

describe("an outline kept in an idea", () => {
  it("comes back as it was, next to the text of the idea", () => {
    const kept = withOutline("Count stock before a sale", points);
    expect(splitOutline(kept)).toEqual({ idea: "Count stock before a sale", outline: points });
    expect(ideaTitle(kept)).toBe("Count stock before a sale");
    expect(renderIdea(kept)).toContain("<strong>Why counts go wrong</strong>");
  });

  it("takes the place of an earlier one, and goes when every point is removed", () => {
    const kept = withOutline("Count stock", points);
    expect(splitOutline(withOutline(kept, [{ heading: "New", note: "" }])).outline).toEqual([
      { heading: "New", note: "" },
    ]);
    expect(withOutline(kept, [])).toBe("Count stock");
  });

  it("leaves an idea without one alone", () => {
    expect(splitOutline("Outline the sale\n- a\n- b")).toEqual({
      idea: "Outline the sale\n- a\n- b",
      outline: [],
    });
  });
});

describe("suggested ideas", () => {
  it("reads a title and a sentence each, and keeps a title once", () => {
    expect(
      parseIdeaList(
        "1. **Count before a sale**: How to check stock in an hour.\n2. Pick a label size: Which one fits.\n3. Count before a sale: Again.",
      ),
    ).toEqual([
      { title: "Count before a sale", note: "How to check stock in an hour." },
      { title: "Pick a label size", note: "Which one fits." },
    ]);
  });
});
