// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cleanPasted, looksLikeMarkdown } from "./paste";

const cleaned = (html: string) => cleanPasted(html).html.replace(/\s+/g, " ").trim();

describe("pasting from a website or a word processor", () => {
  it("keeps headings, lists, links and bold", () => {
    const html = `<h2>Plan</h2><p>A <strong>b</strong> <a href="https://example.com">c</a></p><ul><li>one</li></ul>`;
    expect(cleaned(html)).toBe(html);
  });

  it("leaves out scripts, styles, frames and what the page hides", () => {
    expect(
      cleaned(
        `<style>p{}</style><script>alert(1)</script><iframe src="https://example.com"></iframe>` +
          `<p>shown</p><p style="display: none">hidden</p><p hidden>hidden</p><span style="font-size:0px">hidden</span>`,
      ),
    ).toBe("<p>shown</p>");
  });

  it("says when pictures were left out", () => {
    expect(cleanPasted(`<p>a<img src="https://example.com/a.png"></p>`)).toEqual({
      html: "<p>a</p>",
      pictures: true,
    });
    expect(cleanPasted("<p>a</p>").pictures).toBe(false);
  });

  it("takes away the bold around everything from Google Docs", () => {
    expect(cleaned(`<b style="font-weight:normal"><p>a <b style="font-weight:700">b</b></p></b>`)).toBe(
      `<p>a <b style="font-weight:700">b</b></p>`,
    );
  });

  it("makes lists of the paragraphs that Word writes for them", () => {
    const line = (level: number, sign: string, text: string) =>
      `<p style="mso-list:l0 level${level} lfo1"><span style="mso-list:Ignore">${sign}</span>${text}</p>`;
    expect(
      cleaned(
        `${line(1, "·", "one")}${line(2, "o", "inside")}${line(1, "·", "two")}<p>between</p>${line(1, "1.", "first")}`,
      ),
    ).toBe(
      "<ul><li><p>one</p><ul><li><p>inside</p></li></ul></li><li><p>two</p></li></ul>" +
        "<p>between</p><ol><li><p>first</p></li></ol>",
    );
  });

  it("takes the text out of a table with one cell, and keeps real tables", () => {
    expect(cleaned("<table><tbody><tr><td><p>a</p></td></tr></tbody></table>")).toBe("<p>a</p>");
    expect(cleaned("<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>")).toContain("<table>");
  });

  it("does not touch what comes from a doc", () => {
    const own = `<p data-pm-slice="1 1 []" data-id="x">a</p>`;
    expect(cleanPasted(own)).toEqual({ html: own, pictures: false });
  });
});

describe("text with the signs of Markdown", () => {
  it.each([
    "# Title",
    "- one\n- two",
    "1. one",
    "> said",
    "| a | b |",
    "```\ncode\n```",
    "see [it](https://a.b)",
  ])("is read as Markdown: %s", (text) => expect(looksLikeMarkdown(text)).toBe(true));
  it.each(["Hello", "It costs 3 - 4 euros", "#tag", "2027 was good", "a > b"])("is plain text: %s", (text) =>
    expect(looksLikeMarkdown(text)).toBe(false),
  );
});
