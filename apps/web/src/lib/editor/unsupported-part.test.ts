import { describe, expect, it } from "vitest";
import { SUPPORTED_BODIES, UNSUPPORTED_BODIES } from "./corpus";
import { unsupportedPart } from "./unsupported-part";

describe("the part the visual editor cannot keep", () => {
  const expected: Record<string, string | null> = {
    tableLineBreak: "html",
    tableTooManyCells: null,
    tableStruckText: "strikethrough",
    tableImage: null,
    tableCodePipe: null,
    tableTouchingText: null,
    rawHtml: "html",
    inlineHtml: "html",
    linkClass: "html",
    linkOtherOrder: null,
    linkNoreferrer: null,
    linkTagNoOption: null,
    linkOptionsNoEnd: "html",
    linkInLink: null,
    strikethrough: "strikethrough",
    horizontalRule: "divider",
    headingFour: "heading",
    headingOne: "heading",
    externalImage: null,
    asteriskItalic: null,
    footnote: "footnote",
    taskList: "taskList",
    referenceLink: "referenceLink",
  };
  for (const [name, body] of Object.entries(UNSUPPORTED_BODIES)) {
    it(`names it: ${name}`, () => expect(unsupportedPart(body)).toBe(expected[name]));
  }
  for (const [name, body] of Object.entries(SUPPORTED_BODIES)) {
    it(`names nothing in supported text: ${name}`, () => expect(unsupportedPart(body)).toBeNull());
  }
  it("does not take code for the real thing", () => {
    expect(unsupportedPart("```\n| a |\n|---|\n<b>\n```\n\nUse `~~x~~` here.")).toBeNull();
  });
  it("finds a part behind Windows line endings", () => {
    expect(unsupportedPart("Before\r\n\r\n---\r\n\r\nAfter")).toBe("divider");
  });
});
