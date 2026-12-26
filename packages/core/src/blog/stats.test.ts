import { describe, expect, it } from "vitest";
import { readingMinutes, wordCount } from "./stats";

describe("word count and reading time", () => {
  it("counts words and ignores link and image addresses", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("One two  three\nfour")).toBe(4);
    expect(wordCount("See [the docs](https://example.com/a/very/long/address) now")).toBe(4);
    expect(wordCount("![A chart](/blog/gridora/chart-1.jpg)")).toBe(2);
  });
  it("rounds up at 200 words a minute, minimum one", () => {
    expect(readingMinutes("")).toBe(1);
    expect(readingMinutes("word ".repeat(200))).toBe(1);
    expect(readingMinutes("word ".repeat(201))).toBe(2);
  });
});
