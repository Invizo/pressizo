import { describe, expect, it } from "vitest";
import { ideaPlainText, ideaTitle, renderIdea } from "./idea-text";

describe("an idea as the text of a social post", () => {
  it("leaves plain text as it is", () => {
    expect(ideaPlainText("Black Friday stock tips")).toBe("Black Friday stock tips");
    expect(ideaPlainText("Line one\nline two\n\nNext part")).toBe("Line one\nline two\n\nNext part");
    expect(ideaPlainText("Use snake_case and 5 * 3 = 15 & more")).toBe(
      "Use snake_case and 5 * 3 = 15 & more",
    );
  });

  it("drops bold, italic and quote marks and keeps the words", () => {
    expect(ideaPlainText("Some **bold** and _italic_ text\n\n> A quoted line.")).toBe(
      "Some bold and italic text\n\nA quoted line.",
    );
  });

  it("writes lists the way a post can show them", () => {
    expect(ideaPlainText("Three tips:\n\n- count\n- label\n  - shelves\n- order")).toBe(
      "Three tips:\n\n• count\n• label\n  • shelves\n• order",
    );
    expect(ideaPlainText("1. first\n2. second")).toBe("1. first\n2. second");
    expect(ideaPlainText("3. third\n4. fourth")).toBe("3. third\n4. fourth");
  });

  it("keeps the address of a link, once", () => {
    expect(ideaPlainText("Read [the guide](https://example.com/guide) first")).toBe(
      "Read the guide (https://example.com/guide) first",
    );
    expect(ideaPlainText("See https://example.com/guide")).toBe("See https://example.com/guide");
    expect(ideaPlainText("[https://example.com](https://example.com)")).toBe("https://example.com");
  });
});

describe("an idea shown in the plan", () => {
  it("shows bold, lists and links, and keeps line breaks", () => {
    const html = renderIdea("Some **bold**\nnext\n\n- one\n\n[guide](https://example.com)");
    expect(html).toContain("<strong>bold</strong><br>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">guide</a>',
    );
  });

  it("never runs HTML or unsafe links, and makes no headings or images", () => {
    const html = renderIdea(
      '<img src=x onerror="alert(1)">\n\n[x](javascript:alert(1))\n\n## Big\n\n![a](https://example.com/a.png)',
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain("<h2");
    expect(html).toContain("## Big");
  });
});

describe("the title of an idea's card", () => {
  it("is its first line, in plain words", () => {
    expect(ideaTitle("**New year** stock audit\n\nWith a list to print.")).toBe("New year stock audit");
    expect(ideaTitle("- Count the shelves\n- Count the store room")).toBe("Count the shelves");
    expect(ideaTitle("")).toBe("");
  });
});
