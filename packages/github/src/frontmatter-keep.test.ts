import { SINGLE_SITE } from "@studio/core/testing/site";
import { describe, expect, it } from "vitest";
import { parsePost, serializePost, writePost, type PostFile } from "./frontmatter";

const site = SINGLE_SITE;
const FILE = `---
# made by hand
title:   'Old title'   # keep me
summary: >
  A folded text
  over two lines.
date: 2026-05-01T10:00:00Z
tags: [a, "b",c]
layout: wide
cover:
    image: /images/x.png
    alt: "An x"
    credit: sam
author: sam
nested: {one: 1,two: [x,  y]}
---

The text.
`;

const read = (text: string, s = site): { post: PostFile; frontMatter: string } => {
  const r = parsePost(text, s);
  if (!r.ok) throw new Error(r.errors.join(" "));
  return r;
};
/** Changes the post of `text` and gives back the new file with the lines that differ, old and new. */
function change(text: string, by: Partial<PostFile>, s = site) {
  const { post, frontMatter } = read(text, s);
  const written = writePost({ ...post, ...by }, s, frontMatter);
  if (!written.ok) return { reason: written.reason, text: "", gone: [], added: [] };
  const before = text.split("\n");
  const after = written.text.split("\n");
  return {
    reason: null,
    text: written.text,
    gone: before.filter((l) => !after.includes(l)),
    added: after.filter((l) => !before.includes(l)),
  };
}

describe("a post of a site that keeps what the Studio does not know", () => {
  it("reads the site's names, groups and dates", () => {
    expect(read(FILE).post).toEqual({
      title: "Old title",
      description: "A folded text over two lines.",
      date: "2026-05-01",
      draft: false,
      cover: "/images/x.png",
      coverAlt: "An x",
      tags: ["a", "b", "c"],
      body: "The text.\n",
    });
  });

  it("is the same file when nothing changed", () => {
    expect(change(FILE, {}).text).toBe(FILE);
  });

  it("changes the title line and nothing else, with its quotes and its comment", () => {
    const r = change(FILE, { title: "It's new: yes" });
    expect(r.gone).toEqual(["title:   'Old title'   # keep me"]);
    expect(r.added).toEqual(["title:   'It''s new: yes'   # keep me"]);
  });

  it("changes only the text when only the text changed", () => {
    const r = change(FILE, { body: "Another text.\n" });
    expect(r.gone).toEqual(["The text."]);
    expect(r.text).toContain("date: 2026-05-01T10:00:00Z\n");
  });

  it("changes the day and keeps the time", () => {
    expect(change(FILE, { date: "2026-06-02" }).added).toEqual(["date: 2026-06-02T10:00:00Z"]);
  });

  it("replaces a folded text by a line", () => {
    const r = change(FILE, { description: "Short." });
    expect(r.gone).toEqual(["summary: >", "  A folded text", "  over two lines."]);
    expect(r.added).toEqual(["summary: Short."]);
  });

  it("changes a value inside a group", () => {
    expect(change(FILE, { coverAlt: 'A "y"' }).added).toEqual(['    alt: "A \\"y\\""']);
  });

  it("takes the cover out and leaves the rest of its group", () => {
    const r = change(FILE, { cover: undefined, coverAlt: undefined });
    expect(r.gone).toEqual(["    image: /images/x.png", '    alt: "An x"']);
    expect(r.added).toEqual([]);
  });

  it("takes an emptied group out as a whole", () => {
    const text = "---\ntitle: T\ndate: 2026-05-01\ncover:\n  image: /images/x.png\nlayout: wide\n---\n\nB\n";
    expect(change(text, { cover: undefined }).text).toBe(
      "---\ntitle: T\ndate: 2026-05-01\nlayout: wide\n---\n\nB\n",
    );
  });

  it("adds the draft field when a post is hidden, and a group when a cover is chosen", () => {
    const text = "---\ntitle: T\ndate: 2026-05-01\nlayout: wide\n---\n\nB\n";
    expect(change(text, { draft: true }).added).toEqual(["draft: true"]);
    expect(change(text, { cover: "/images/y.png", coverAlt: "A yard" }).added).toEqual([
      "cover:",
      "  image: /images/y.png",
      "  alt: A yard",
    ]);
  });

  it("adds a field to a group that is there, in the group's own indent", () => {
    const text = "---\ntitle: T\ndate: 2026-05-01\ncover:\n    credit: sam\nlayout: wide\n---\n\nB\n";
    expect(change(text, { cover: "/images/y.png" }).text).toContain(
      "cover:\n    credit: sam\n    image: /images/y.png\nlayout: wide\n",
    );
  });

  it("fills a field that is there without a value", () => {
    const text = "---\ntitle: T\nsummary:\ndate: 2026-05-01\ncover:\n---\n\nB\n";
    const r = change(text, { description: "New.", cover: "/images/y.png" });
    expect(r.text).toContain("summary: New.\n");
    expect(r.text).toContain("cover:\n  image: /images/y.png\n");
  });

  it("keeps the shape of a list of tags", () => {
    const lines = "---\ntitle: T\ndate: 2026-05-01\ntags:\n  - one\n  - two\nlayout: wide\n---\n\nB\n";
    expect(change(lines, { tags: ["one", "three: four"] }).text).toContain(
      'tags:\n  - one\n  - "three: four"\nlayout: wide\n',
    );
    expect(change(FILE, { tags: ["a", "d [e]"] }).added).toEqual(['tags: [a, "d [e]"]']);
    const words = "---\ntitle: T\ndate: 2026-05-01\ntags: one, two\n---\n\nB\n";
    expect(read(words).post.tags).toEqual(["one", "two"]);
    expect(change(words, { tags: ["one", "three"] }).added).toEqual(["tags: one, three"]);
    expect(change(lines, { tags: [] }).text).toBe(
      "---\ntitle: T\ndate: 2026-05-01\nlayout: wide\n---\n\nB\n",
    );
  });

  it.each([
    ["with a comma", "[a, 'b, c']"],
    ["longer than the editor holds", `[${"x".repeat(41)}]`],
    ["more than the editor holds", `[${Array.from({ length: 21 }, (_, i) => `t${i}`).join(", ")}]`],
  ])("leaves tags %s alone, and says so when they should change", (_name, tags) => {
    const text = `---\ntitle: T\ndate: 2026-05-01\ntags: ${tags}\n---\n\nB\n`;
    expect(read(text).post.tags).toBeUndefined();
    expect(change(text, { title: "U", tags: [] }).gone).toEqual(["title: T"]);
    expect(change(text, { tags: ["mine"] }).reason).toContain("more than the Studio can show");
  });

  it("puts a text behind a file that ended with its frontmatter", () => {
    const text = "---\ntitle: T\ndate: 2026-05-01\n---";
    expect(change(text, {}).text).toBe(text);
    expect(change(text, { body: "New" }).text).toBe(`${text}\nNew`);
  });

  it("does not take a file the editor would cut", () => {
    for (const [line, reason] of [
      [`title: ${"x".repeat(301)}`, /title is 301 characters. The Studio holds at most 300/],
      [`title: T\nsummary: ${"x".repeat(1001)}`, /summary is 1001 characters/],
      ["title: T\nsummary: [a]", /summary must be text/],
    ] as const) {
      const r = parsePost(`---\n${line}\ndate: 2026-05-01\n---\n\nB\n`, site);
      expect(!r.ok && r.errors.join(" ")).toMatch(reason);
    }
  });

  it("does not touch tags it cannot read", () => {
    const text = "---\ntitle: T\ndate: 2026-05-01\ntags:\n  - name: one\n---\n\nB\n";
    expect(read(text).post.tags).toBeUndefined();
    expect(change(text, { title: "U" }).gone).toEqual(["title: T"]);
  });

  it("keeps the line ends of another system", () => {
    const text = FILE.replaceAll("\n", "\r\n");
    const r = change(text, { title: "New" });
    expect(r.added).toEqual(["title:   'New'   # keep me\r"]);
    expect(r.text.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("keeps a mark at the start, no empty line before the text, and no line break at the end", () => {
    const text = "\uFEFF---\ntitle: T\ndate: 2026-05-01\n---\nText right away";
    expect(change(text, {}).text).toBe(text);
    expect(change(text, { title: "U" }).text).toBe(text.replace("title: T", "title: U"));
  });

  it("changes a value in a group that stands on one line, with quotes where it needs them", () => {
    const text = "---\ntitle: T\ndate: 2026-05-01\ncover: {image: /images/x.png, alt: X}\n---\n\nB\n";
    expect(change(text, { coverAlt: "One, two" }).added).toEqual([
      'cover: {image: /images/x.png, alt: "One, two"}',
    ]);
  });

  it.each([
    [
      "a new field for a group on one line",
      "cover: {credit: sam}",
      { cover: "/images/y.png" },
      "cover.image",
    ],
    ["a value other fields refer to", "summary: &s Hello\nintro: *s", { description: "New" }, "summary"],
    ["a value that refers to another", "intro: &s Hello\nsummary: *s", { description: "New" }, "summary"],
  ])("stops instead of guessing: %s", (_name, lines, by, field) => {
    const r = change(`---\ntitle: T\ndate: 2026-05-01\n${lines}\n---\n\nB\n`, by);
    expect(r.reason).toContain(`"${field}"`);
    expect(r.reason).toContain("Change it on GitHub");
  });

  it("does not read a file with a field twice", () => {
    const r = parsePost("---\ntitle: T\ntitle: U\ndate: 2026-05-01\n---\nB\n", site);
    expect(!r.ok && r.errors.join()).toMatch(/not valid YAML/);
  });

  it("says that TOML is not read", () => {
    const r = parsePost('+++\ntitle = "T"\n+++\nB\n', site);
    expect(!r.ok && r.errors.join()).toMatch(/TOML/);
  });
});

describe("a new post of such a site", () => {
  const post: PostFile = { title: "Hello", description: "", date: "2026-05-01", draft: true, body: "B" };
  it("has the site's names and no empty fields", () => {
    expect(serializePost(post, site)).toBe("---\ntitle: Hello\ndate: 2026-05-01\ndraft: true\n---\n\nB\n");
  });
  it("puts cover and description of the cover into their group, and tags where the site has them", () => {
    expect(
      serializePost({ ...post, cover: "/images/a.png", coverAlt: "A", tags: ["stock", "sync"] }, site),
    ).toContain("draft: true\ncover:\n  image: /images/a.png\n  alt: A\ntags:\n  - stock\n  - sync\n---\n");
  });
  it("can keep the date in a group", () => {
    const grouped = { ...site, fields: { ...site.fields, date: "meta.date" } };
    expect(serializePost(post, grouped)).toContain("meta:\n  date: 2026-05-01\n");
    expect(read(serializePost(post, grouped), grouped).post.date).toBe("2026-05-01");
  });
  it("says published instead of draft when the site does", () => {
    const other = {
      ...site,
      fields: { ...site.fields, visibility: { field: "published", visibleWhen: true } },
    };
    expect(serializePost(post, other)).toContain("published: false\n");
    expect(serializePost({ ...post, draft: false }, other)).toContain("published: true\n");
    expect(read("---\ntitle: T\ndate: 2026-05-01\npublished: false\n---\nB\n", other).post.draft).toBe(true);
    expect(read("---\ntitle: T\ndate: 2026-05-01\n---\nB\n", other).post.draft).toBe(false);
  });
  it("comes back unchanged from its own file", () => {
    const text = serializePost({ ...post, cover: "/images/a.png", coverAlt: "A", tags: ["x"] }, site);
    expect(change(text, {}).text).toBe(text);
  });
});

describe("many shapes of files", () => {
  // Every field written in several ways, combined: only the changed field's lines may differ.
  const titles = [
    "title: Old",
    'title: "Old" # note',
    "title: 'Old'",
    "title: |-\n  Old",
    "title: >-\n    Old",
  ];
  const summaries = ["summary: Was", "summary:", "", "summary: >\n  Was\n  this\n", "summary: |+\n  Was\n\n"];
  const covers = [
    "",
    "cover:\n  image: /i/x.png",
    "cover: {image: /i/x.png,alt: X}",
    "cover:\n- a",
    "cover:",
  ];
  const rest = ["", "# end", "list:\n- a\n-   b", "x: {y: [1,  2]}\n\n# end"];
  const filesWith = (t: string) =>
    summaries.flatMap((s, b) =>
      covers.flatMap((c, d) =>
        rest.map((r, e) => {
          const lines = [t, s, "date: 2026-05-01", c, r].filter(Boolean);
          const by = (titles.indexOf(t) + b + d + e) % lines.length;
          return `---\n${[...lines.slice(by), ...lines.slice(0, by)].join("\n")}\n---\n\nB\n`;
        }),
      ),
    );
  const edits: Partial<PostFile>[] = [
    { title: "New: it's" },
    { description: "Now # this" },
    { description: "" },
    { draft: true },
    { cover: "/i/y.png", coverAlt: "A yard" },
    { cover: undefined, coverAlt: undefined },
    { tags: ["a", "b: c"] },
    { date: "2026-07-08" },
  ];

  // 800 files are written for each title, which takes longer than the usual limit on a busy computer.
  it.each(titles)(
    "read back as written, or stop, and keep every other line: %j",
    (title) => {
      let written = 0;
      const stopped = new Set<string>();
      for (const text of filesWith(title)) {
        const parsed = parsePost(text, site);
        if (!parsed.ok) continue;
        expect(change(text, {}).text).toBe(text);
        for (const by of edits) {
          const result = writePost({ ...parsed.post, ...by }, site, parsed.frontMatter);
          if (!result.ok) {
            stopped.add(/"(.*?)"/.exec(result.reason)![1]!);
            continue;
          }
          written++;
          const again = read(result.text);
          const want = { ...parsed.post, ...by };
          if (!want.cover) delete want.coverAlt;
          expect(again.post, `${text}\n${result.text}`).toEqual(JSON.parse(JSON.stringify(want)));
          if (text.includes("# end")) expect(result.text).toContain("# end");
          if (text.includes("list:")) expect(result.text).toContain("list:\n- a\n-   b");
          if (text.includes("x: {y")) expect(result.text).toContain("x: {y: [1,  2]}\n\n# end");
          expect(result.text.endsWith("---\n\nB\n")).toBe(true);
        }
      }
      expect(written).toBeGreaterThan(400);
      expect([...stopped]).toEqual(["cover.image"]);
    },
    30_000,
  );
});
