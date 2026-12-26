import { describe, expect, it } from "vitest";
import { renderSkill, skillExcerpt } from "./skill-text";

describe("a skill as formatted text", () => {
  it("shows headings, lists, tables and code, and keeps single line breaks", () => {
    const html = renderSkill(
      "# Voice\n\nPlain words.\nShort sentences.\n\n- one\n- **two**\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```\ncode\n```",
    );
    expect(html).toContain("Plain words.<br>");
    expect(html).toContain("<strong>two</strong>");
    expect(html).toContain("<table>");
    expect(html).toContain("<pre><code>code");
  });
  it("puts its headings below the headings of the page", () => {
    const html = renderSkill("# A\n\n## B\n\n###### C");
    expect(html).toContain('<h3 class="h1">A</h3>');
    expect(html).toContain('<h4 class="h2">B</h4>');
    expect(html).toContain('<h6 class="h6">C</h6>');
  });
  it("shows task lists as named boxes nobody can tick", () => {
    const html = renderSkill("- [ ] open\n- [x] **done**\n- [link](https://example.com)");
    expect(html).toContain('<li class="task"><input type="checkbox" disabled aria-label="Not done"> open');
    expect(html).toContain(
      '<li class="task"><input type="checkbox" disabled checked aria-label="Done"> <strong>',
    );
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  });
  it("never runs HTML or script links, and loads no picture", () => {
    const html = renderSkill(
      "<example>x</example>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))\n\n![Chart](https://example.com/c.png)",
    );
    expect(html).toContain("&lt;example&gt;");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript');
    expect(html).toContain(
      '<a href="https://example.com/c.png" target="_blank" rel="noopener noreferrer">Chart</a>',
    );
  });
});

describe("a skill in the list of saved skills", () => {
  it("is its words without the marks, one line for each part", () => {
    expect(
      skillExcerpt(
        "## Voice\n\nBe **plain** and `short`.\nNo jargon.\n\n- [x] one\n- [two](https://example.com)",
      ),
    ).toBe("Voice\nBe plain and short.\nNo jargon.\none\ntwo");
    expect(skillExcerpt("```\na\nb\n```")).toBe("a\nb");
  });
});
