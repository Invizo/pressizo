import { describe, expect, it } from "vitest";
import { readSchemaMarkup } from "./schema-markup";

const FAQ = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] };
const items = (text: string) => {
  const read = readSchemaMarkup(text);
  return read.ok ? read.items : read.message;
};

describe("the schema markup of a post", () => {
  it("is nothing while the field is empty", () => {
    expect(items("  \n")).toEqual([]);
  });

  it("is one object, a list of them, or a graph", () => {
    const graph = { "@context": "https://schema.org", "@graph": [{ "@type": "Person" }] };
    expect(items(JSON.stringify(FAQ))).toEqual([FAQ]);
    expect(items(JSON.stringify([FAQ, graph]))).toEqual([FAQ, graph]);
  });

  it("may be pasted with its script tags, as generators give it", () => {
    const tag = `<script type="application/ld+json">\n${JSON.stringify(FAQ)}\n</script>`;
    expect(items(tag)).toEqual([FAQ]);
    expect(items(`<!-- FAQ -->\n${tag}\n${tag}`)).toEqual([FAQ, FAQ]);
  });

  it("keeps HTML inside an answer", () => {
    const answer = { ...FAQ, text: "<p>Yes, <b>it is</b>.</p>" };
    expect(items(JSON.stringify(answer))).toEqual([answer]);
  });

  it("says what is wrong with it", () => {
    for (const text of [
      '{"@type": "FAQPage"',
      "FAQPage",
      `<b>${JSON.stringify(FAQ)}</b>`,
      "<script></script>",
    ])
      expect(items(text)).toMatch(/not valid JSON/);
    for (const wrong of [
      {},
      5,
      null,
      [],
      [FAQ, "x"],
      { "@type": "FAQPage" },
      { "@context": "https://schema.org" },
    ])
      expect(items(JSON.stringify(wrong))).toMatch(/@context.*@type/);
    expect(items(JSON.stringify({ ...FAQ, "@context": "https://example.com" }))).toMatch(/@context/);
  });
});
