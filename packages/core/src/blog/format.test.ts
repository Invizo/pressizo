import { describe, expect, it } from "vitest";
import { applyFormat } from "./format";

describe("toolbar edits", () => {
  it("bolds the selection and keeps it selected", () => {
    const r = applyFormat("a big day", 2, 5, "bold");
    expect(r.text).toBe("a **big** day");
    expect(r.text.slice(r.start, r.end)).toBe("big");
  });
  it("inserts a placeholder when nothing is selected", () => {
    const r = applyFormat("", 0, 0, "italic");
    expect(r.text).toBe("_italic text_");
    expect(r.text.slice(r.start, r.end)).toBe("italic text");
  });
  it("prefixes each selected line for headings, lists and quotes", () => {
    expect(applyFormat("one\ntwo\nthree", 0, 7, "ul").text).toBe("- one\n- two\nthree");
    expect(applyFormat("one\ntwo", 0, 7, "ol").text).toBe("1. one\n2. two");
    expect(applyFormat("x\nTitle here", 4, 4, "h2").text).toBe("x\n## Title here");
    expect(applyFormat("said", 0, 4, "quote").text).toBe("> said");
  });
  it("makes inline code or a fenced block", () => {
    expect(applyFormat("run it", 0, 3, "code").text).toBe("`run` it");
    expect(applyFormat("a\nb", 0, 3, "code").text).toBe("```\na\nb\n```");
  });
  it("makes a link and selects the address", () => {
    const r = applyFormat("see docs", 4, 8, "link");
    expect(r.text).toBe("see [docs](https://)");
    expect(r.text.slice(r.start, r.end)).toBe("https://");
  });
  it("puts an image on its own paragraph", () => {
    expect(applyFormat("Intro", 5, 5, "image", "![A](/blog/x/a.jpg)").text).toBe(
      "Intro\n\n![A](/blog/x/a.jpg)",
    );
  });
  it("puts a table on its own lines, with the first heading selected", () => {
    const r = applyFormat("Intro\nMore", 2, 2, "table");
    expect(r.text).toBe("Intro\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n|  |  |\n\nMore");
    expect(r.text.slice(r.start, r.end)).toBe("Column 1");
  });
});
