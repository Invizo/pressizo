import { describe, expect, it } from "vitest";
import { linkTag, plainLinks, readLinkTag } from "./link-options";
import { renderForWebsite, renderMarkdown } from "./markdown";
import { seoReport } from "./seo-score";
import { wordCount } from "./stats";

const url = "https://example.com";
const none = { newTab: false, nofollow: false, sponsored: false, ugc: false };
const site = (text: string) => renderForWebsite(text, new Map());

describe("the tag of a link with options", () => {
  it.each([
    [{ newTab: true }, `<a href="${url}" target="_blank" rel="noopener">`],
    [{ nofollow: true }, `<a href="${url}" rel="nofollow">`],
    [{ sponsored: true }, `<a href="${url}" rel="sponsored">`],
    [{ ugc: true }, `<a href="${url}" rel="ugc">`],
    [
      { ugc: true, sponsored: true, nofollow: true, newTab: true },
      `<a href="${url}" target="_blank" rel="noopener nofollow sponsored ugc">`,
    ],
  ])("is written and read back: %o", (options, tag) => {
    expect(linkTag({ href: url }, options)).toBe(tag);
    expect(readLinkTag(tag)).toMatchObject({ href: url, title: null, options: { ...none, ...options } });
    expect(readLinkTag(`see ${tag}this</a>`, 4)?.length).toBe(tag.length);
  });

  it("is not needed without an option", () => {
    expect(linkTag({ href: url }, none)).toBeNull();
  });

  it("keeps an address and a title with signs of HTML", () => {
    const link = { href: `${url}/?a=1&copy=2&q="x"<y>`, title: 'He said "yes" & left' };
    const tag = linkTag(link, { sponsored: true })!;
    expect(tag).toBe(
      `<a href="${url}/?a=1&amp;copy=2&amp;q=&quot;x&quot;&lt;y&gt;" title="He said &quot;yes&quot; &amp; left" rel="sponsored">`,
    );
    expect(readLinkTag(tag)).toMatchObject(link);
  });

  it("is read in another order and with noreferrer, as WordPress writes it", () => {
    expect(readLinkTag(`<a rel="noreferrer noopener nofollow" target="_blank" href="${url}">`)).toMatchObject(
      {
        href: url,
        rel: "noopener noreferrer nofollow",
        options: { ...none, newTab: true, nofollow: true },
      },
    );
  });

  it.each([
    ["no address", '<a rel="nofollow">'],
    ["a handler", `<a href="${url}" onclick="alert(1)">`],
    ["a style", `<a href="${url}" style="position:fixed">`],
    ["a class", `<a class="x" href="${url}">`],
    ["another target", `<a href="${url}" target="_top">`],
    ["another rel", `<a href="${url}" rel="opener">`],
    ["the same attribute twice", `<a href="${url}" href="${url}/2">`],
    ["no quotation marks", `<a href=${url}>`],
    ["single quotation marks", `<a href='${url}'>`],
    ["another element", `<area href="${url}">`],
    ["a tag that closes itself", `<a href="${url}"/>`],
  ])("is none with %s", (_name, tag) => {
    expect(readLinkTag(tag)).toBeNull();
  });
});

describe("what a website gets", () => {
  it("has the options on the link", () => {
    expect(
      site(`Buy <a href="${url}" target="_blank" rel="noopener nofollow sponsored ugc">this one</a>.`),
    ).toBe(
      `<p>Buy <a href="${url}" target="_blank" rel="noopener nofollow sponsored ugc">this one</a>.</p>\n`,
    );
  });

  it("has noopener on every link that opens a new tab, also on one written by hand", () => {
    expect(site(`<a href="${url}" target="_blank">x</a>`)).toBe(
      `<p><a href="${url}" target="_blank" rel="noopener">x</a></p>\n`,
    );
  });

  it("has Markdown inside and around such a link, and code left alone", () => {
    expect(site(`**<a href="${url}" rel="ugc">a _b_ \`</a>\` c</a>**`)).toBe(
      `<p><strong><a href="${url}" rel="ugc">a <em>b</em> <code>&lt;/a&gt;</code> c</a></strong></p>\n`,
    );
    expect(site(`\`<a href="${url}" rel="ugc">x</a>\``)).not.toContain("<a ");
  });

  it("has it in a list and in a table", () => {
    const link = `<a href="${url}" rel="nofollow">x</a>`;
    expect(site(`- ${link}`)).toContain(`<li>${link}</li>`);
    expect(site(`| a |\n| --- |\n| ${link} |`)).toContain(`<td>${link}</td>`);
  });

  it("gets one link when the words look like an address", () => {
    expect(site(`<a href="${url}" rel="ugc">https://example.com/shown</a>`)).toBe(
      `<p><a href="${url}" rel="ugc">https://example.com/shown</a></p>\n`,
    );
  });

  it.each([
    '<a href="javascript:alert(1)" rel="nofollow">x</a>',
    '<a href="JAVASCRIPT&#58;alert(1)">x</a>',
    '<a href="java&#x0A;script:alert(1)">x</a>',
    '<a href="&amp;#106;avascript:alert(1)">x</a>',
    '<a href="data:text/html,hi">x</a>',
    `<a href="${url}" onclick="alert(1)">x</a>`,
    `<a href="${url}" rel="nofollow">without an end`,
    `<a href="${url}" title="><img src=x onerror=alert(1)>">x</a>`,
    "<img src=x onerror=alert(1)>",
  ])("never gets %s as HTML", (text) => {
    for (const html of [site(text), renderMarkdown(text)]) {
      expect(html).not.toMatch(/<(?!\/?(?:p|a)\b)/);
      for (const [tag] of html.matchAll(/<a\b[^>]*>/g)) {
        // What the text names itself may become a link as plain text, but nothing of the refused tag may stay on it.
        expect(tag).toMatch(
          /^<a href="https:\/\/example\.com[^"]*"(?: target="_blank" rel="noopener noreferrer")?>$/,
        );
      }
    }
  });

  it("is quick with thousands of tags that never end", () => {
    const start = performance.now();
    site(`<a href="${url}" rel="ugc">x `.repeat(20_000));
    site(`[<a href="${url}" rel="ugc">x `.repeat(5_000));
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

it("the preview shows the options and never leaves the editor", () => {
  expect(renderMarkdown(`<a href="${url}" rel="sponsored">x</a>`)).toBe(
    `<p><a href="${url}" rel="noopener noreferrer sponsored" target="_blank">x</a></p>\n`,
  );
  expect(renderMarkdown(`[x](${url})`)).toBe(
    `<p><a href="${url}" target="_blank" rel="noopener noreferrer">x</a></p>\n`,
  );
});

describe("the checks of a post", () => {
  const body = `Read <a href="${url}" title="A title" rel="sponsored">two words</a> now`;
  it("turn such a link into a plain one", () => {
    expect(plainLinks(body)).toBe(`Read [two words](${url}) now`);
    expect(plainLinks("Some <b>bold</b> text")).toBe("Some <b>bold</b> text");
  });
  it("count its words and not its address", () => {
    expect(wordCount(body)).toBe(4);
  });
  it("count it as a link to another website", () => {
    const report = (text: string) =>
      JSON.stringify(seoReport({ ...POST, body: text }).groups.map((g) => g.checks.map((c) => [c.id, c.ok])));
    expect(report(body)).toBe(report(`Read [two words](${url}) now`));
    expect(report(body)).not.toBe(report("Read two words now"));
  });
});

const POST = {
  keyword: "",
  title: "Title",
  seoTitle: "",
  slug: "title",
  description: "",
  cover: "",
  coverAlt: "",
  siteUrl: "https://shop.example.org",
} as unknown as Omit<Parameters<typeof seoReport>[0], "body">;
