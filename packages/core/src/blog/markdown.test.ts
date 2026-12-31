import { describe, expect, it } from "vitest";
import { renderForWebsite, renderMarkdown, sectionHeadings } from "./markdown";

describe("preview markdown", () => {
  it("renders the common elements", () => {
    const html = renderMarkdown(
      "## Title\n\nSome **bold** and _soft_ text.\n\n- one\n- two\n\n> quoted\n\n`code`",
    );
    expect(html).toContain("<h2>Title</h2>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("<code>code</code>");
  });
  it("never runs raw HTML or script links", () => {
    const html = renderMarkdown(
      "<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n<img src=x onerror=alert(1)>",
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain("<img src=x");
  });
  it("shows library images through the map and flags others", () => {
    const html = renderMarkdown("![Chart](/blog/a/c-1.jpg)\n\n![Other](https://example.com/x.png)", {
      "/blog/a/c-1.jpg": "/api/media/1/file",
    });
    expect(html).toContain('src="/api/media/1/file"');
    expect(html).toContain('alt="Chart"');
    expect(html).toContain("Image not in the library");
  });
  it("lists level 2 headings", () => {
    expect(sectionHeadings("## A\n\ntext\n\n### no\n\n## B")).toEqual(["A", "B"]);
  });
});

describe("text for a website", () => {
  const images = new Map([
    ["/blog/a/c-1.jpg", { src: "https://studio.example.com/c-1.jpg", width: 800, height: 450 }],
  ]);
  it("shows scripts and raw HTML as text, and drops unsafe links", () => {
    const html = renderForWebsite(
      "<script>alert(1)</script>\n\n[x](javascript:alert(1)) [y](data:text/html,hi) [z](vbscript:x)\n\n<img src=x onerror=alert(1)>",
      images,
    );
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/<script|<img|href=/);
  });
  it("gives a library picture its full address and size", () => {
    expect(renderForWebsite('![A "chart"](/blog/a/c-1.jpg)', images)).toContain(
      '<img src="https://studio.example.com/c-1.jpg" alt="A &quot;chart&quot;" loading="lazy" width="800" height="450">',
    );
  });
  it("puts the description where a picture is missing", () => {
    expect(renderForWebsite("![Sales <2026>](https://example.com/x.png)", images)).toBe(
      "<p>Sales &lt;2026&gt;</p>\n",
    );
  });
  it("leaves it to the website where links open", () => {
    expect(renderForWebsite("[a](https://example.com)", images)).toBe(
      '<p><a href="https://example.com">a</a></p>\n',
    );
  });
});

describe("the table of contents", () => {
  const TEXT = "Intro\n\n## What it *costs*\n\n### Fees\n\n## `R&D`: <b>\n\n## What it costs\n\n> ## Quoted";
  const render = (text: string) => renderForWebsite(text, new Map(), { contents: true });

  it("stands before the first H2 and links to every one, each with an address of its own", () => {
    expect(render(TEXT)).toBe(
      [
        "<p>Intro</p>",
        '<nav class="post-contents" aria-label="Table of contents">',
        "<p><strong>Table of contents</strong></p>",
        "<ul>",
        '<li><a href="#what-it-costs">What it costs</a></li>',
        '<li><a href="#r-d-b">R&amp;D: &lt;b&gt;</a></li>',
        '<li><a href="#what-it-costs-2">What it costs</a></li>',
        "</ul>",
        "</nav>",
        '<h2 id="what-it-costs">What it <em>costs</em></h2>',
        "<h3>Fees</h3>",
        '<h2 id="r-d-b"><code>R&amp;D</code>: &lt;b&gt;</h2>',
        '<h2 id="what-it-costs-2">What it costs</h2>',
        "<blockquote>",
        "<h2>Quoted</h2>",
        "</blockquote>",
        "",
      ].join("\n"),
    );
  });
  it("has addresses in every script, and one for a heading of signs", () => {
    const html = render("## বাড়ি কেনা\n\n## ???");
    expect(html).toContain('<a href="#বাড়ি-কেনা">');
    expect(html).toContain('<h2 id="section">???</h2>');
  });
  it("is left out below two headings, and the text is as before without the option", () => {
    expect(render("Intro\n\n## One")).toBe("<p>Intro</p>\n<h2>One</h2>\n");
    expect(renderForWebsite(TEXT, new Map())).not.toMatch(/<nav| id=/);
  });
  it("is in the preview too", () => {
    expect(renderMarkdown(TEXT, {}, { contents: true })).toContain('<a href="#what-it-costs">');
    expect(renderMarkdown(TEXT)).not.toContain("<nav");
  });
});
