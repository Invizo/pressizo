import { describe, expect, it } from "vitest";
import { seoReport, toneOf, type SeoInput } from "./seo-score";

const words = (n: number) => "Folding takes time. ".repeat(Math.ceil(n / 3));
const good: SeoInput = {
  keyword: "paper boat",
  title: "Paper boat in 5 steps",
  seoTitle: "",
  slug: "paper-boat-steps",
  description: "How to fold a paper boat that floats.",
  coverAlt: "",
  siteUrl: "https://example.com",
  body: [
    "A paper boat needs one sheet.",
    "## Fold the paper boat",
    ...Array.from({ length: 11 }, () => `${words(60)} Then the paper boat gets its next fold.`),
    "![A paper boat on water](/blog/toys/boat.png)",
    "See [other toys](https://example.com/toys) and [the history](https://example.org/history).",
  ].join("\n\n"),
};
const passed = (input: SeoInput) =>
  Object.fromEntries(
    seoReport(input)
      .groups.flatMap((g) => g.checks)
      .map((c) => [c.id, c.ok]),
  );

describe("the SEO checks of a post", () => {
  it("gives 100 when every check passes", () => {
    expect(Object.entries(passed(good)).filter(([, ok]) => !ok)).toEqual([]);
    expect(seoReport(good).score).toBe(100);
  });

  it("asks for a focus keyword first, and does not list what needs one", () => {
    const report = seoReport({ ...good, keyword: "  " });
    expect(report.groups[0]!.checks.map((c) => c.id)).toEqual(["keyword", "length"]);
    expect(report.score).toBeLessThan(50);
  });

  it("looks for the keyword as whole words, whatever the capitals and signs between them", () => {
    expect(passed({ ...good, title: "The PAPER-BOAT book, 2nd part" }).inTitle).toBe(true);
    expect(passed({ ...good, title: "Paper boating for 2" }).inTitle).toBe(false);
  });

  it("finds keywords with letters outside English, in the text and in the address", () => {
    const de = { ...good, keyword: "Größe wählen", title: "Größe wählen", slug: "grosse-wahlen" };
    expect(passed(de).inTitle).toBe(true);
    expect(passed({ ...de, slug: "gro-e-wahlen" }).inAddress).toBe(true);
    // A permalink has latin letters only, so it is not asked for these.
    expect(passed({ ...good, keyword: "নৌকা", title: "কাগজের নৌকা" })).toMatchObject({
      inTitle: true,
      inAddress: true,
    });
  });

  it("reads the SEO title when there is one, since that is what a search shows", () => {
    expect(passed({ ...good, seoTitle: "Something else" }).inTitle).toBe(false);
  });

  it("does not count addresses, picture names or code as text", () => {
    const body =
      "[here](https://example.com/paper-boat) ![x](/blog/a/paper-boat.png)\n\n```\npaper boat\n```";
    expect(passed({ ...good, body }).inText).toBe(false);
  });

  it("tells links to the own website from links to others", () => {
    const own = passed({ ...good, body: "[a](/blog/x) and [b](https://www.example.com/y)" });
    expect([own.linkOwn, own.linkOther]).toEqual([true, false]);
    const other = passed({ ...good, body: "[a](https://notexample.com/)" });
    expect([other.linkOwn, other.linkOther]).toEqual([false, true]);
  });

  it("says when the keyword is used too rarely or too often", () => {
    expect(passed({ ...good, body: `paper boat ${words(900)}` }).density).toBe(false);
    expect(passed({ ...good, body: "paper boat ".repeat(50) }).density).toBe(false);
  });

  it("is empty but whole for an empty post", () => {
    const empty = { ...good, keyword: "", title: "", slug: "", description: "", body: "" };
    expect(seoReport(empty).score).toBe(0);
  });

  it("calls a score good, middling or low", () => {
    expect([100, 81, 80, 51, 50, 0].map(toneOf)).toEqual(["ok", "ok", "warn", "warn", "crit", "crit"]);
  });
});
