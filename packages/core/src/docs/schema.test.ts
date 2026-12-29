import { describe, expect, it } from "vitest";
import { DOC_LIMITS, emptyDoc, mentionsIn, parseDoc, refsIn, unitsOf, wordsOf, type DocJson } from "./schema";

const FILE = "0b5f6a52-6f0c-4b9a-9a55-0f7a3c1d2e3f";
const OTHER = "1c6f7b63-7a1d-4cab-8b66-1a8b4d2e3f40";
const text = (value: string, marks?: unknown[]) => ({
  type: "text",
  text: value,
  ...(marks ? { marks } : {}),
});
const p = (...content: unknown[]) => ({ type: "paragraph", ...(content.length ? { content } : {}) });
const doc = (...content: unknown[]) => ({ type: "doc", content });
const link = (href: string) => ({ type: "link", attrs: { href } });
const refused = (value: unknown) => {
  const read = parseDoc(value);
  return read.ok ? null : read.reason;
};

describe("reading a doc", () => {
  it("takes every block the editor offers", () => {
    const all = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Plan")] },
      { type: "heading", attrs: { level: 3 }, content: [text("Details")] },
      p(
        text("bold", [{ type: "bold" }]),
        text("it", [{ type: "italic" }]),
        text("out", [{ type: "strike" }]),
      ),
      p(text("a link", [link("https://example.com/a?b=1")]), text("inside", [link("/posts/1")])),
      { type: "bulletList", content: [{ type: "listItem", content: [p(text("one"))] }] },
      {
        type: "orderedList",
        attrs: { start: 3 },
        content: [{ type: "listItem", content: [p(text("three"))] }],
      },
      {
        type: "taskList",
        content: [{ type: "taskItem", attrs: { checked: true }, content: [p(text("done"))] }],
      },
      {
        type: "toggle",
        content: [{ type: "toggleTitle", content: [text("More")] }, p(text("inside"))],
      },
      { type: "note", content: [p(text("Mind this"))] },
      { type: "blockquote", content: [p(text("said"))] },
      { type: "horizontalRule" },
      { type: "picture", attrs: { media: FILE, alt: "A shelf" } },
      { type: "docLink", attrs: { doc: FILE } },
      { type: "postLink", attrs: { kind: "blog", post: FILE } },
      { type: "ideaList", attrs: { app: "gridora", month: "2027-03", topic: "tips" } },
      p({ type: "mention", attrs: { kind: "person", id: FILE } }, { type: "hardBreak" }),
      {
        type: "table",
        content: [
          { type: "tableRow", content: [{ type: "tableHeader", content: [p(text("Name"))] }] },
          { type: "tableRow", content: [{ type: "tableCell", content: [p(text("Shelf"))] }] },
        ],
      },
    );
    const read = parseDoc(all);
    expect(read.ok).toBe(true);
  });

  it("starts empty with one line", () => {
    expect(parseDoc(emptyDoc())).toMatchObject({ ok: true });
    expect(wordsOf(emptyDoc())).toBe("");
  });

  it("refuses blocks and signs it does not know", () => {
    expect(refused(doc({ type: "iframe", attrs: { src: "https://example.com" } }))).toBe("unknown");
    expect(refused(doc(p(text("x", [{ type: "underlineTwice" }]))))).toBe("unknown");
    expect(refused(doc())).toBe("unknown");
    expect(refused(doc({ type: "listItem", content: [p()] }))).toBe("unknown");
    expect(refused({ type: "paragraph" })).toBe("unknown");
    for (const value of [null, "text", 4, [], {}]) expect(refused(value)).toBe("unknown");
  });

  it("refuses addresses that run something or load from elsewhere", () => {
    for (const href of [
      "javascript:alert(1)",
      " javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,x",
      "//example.com/x",
      "/\t/example.com/x",
      "/\n/example.com/x",
      "/\\example.com/x",
      "ftp://example.com",
      "",
      null,
      4,
    ])
      expect(refused(doc(p(text("x", [{ type: "link", attrs: { href } }])))), String(href)).toBe("unknown");
    expect(refused(doc({ type: "picture", attrs: { media: "https://example.com/a.png" } }))).toBe("unknown");
    expect(refused(doc({ type: "picture", attrs: {} }))).toBe("unknown");
  });

  it("refuses values that are not what the block holds", () => {
    expect(refused(doc({ type: "heading", attrs: { level: 1 }, content: [text("x")] }))).toBe("unknown");
    expect(refused(doc(p({ type: "mention", attrs: { kind: "contact", id: FILE } })))).toBe("unknown");
    expect(refused(doc(p({ type: "mention", attrs: { kind: "day", id: "2027-02-30" } })))).toBe("unknown");
    // A day in the place of a number would stop the lookup of every name in the doc.
    for (const kind of ["person", "doc", "blog", "social"])
      expect(refused(doc(p({ type: "mention", attrs: { kind, id: "2027-02-28" } }))), kind).toBe("unknown");
    expect(refused(doc(p({ type: "mention", attrs: { kind: "day", id: FILE } })))).toBe("unknown");
    expect(refused(doc({ type: "ideaList", attrs: { month: "March" } }))).toBe("unknown");
    expect(refused(doc({ type: "paragraph", attrs: { id: "<script>" } }))).toBe("unknown");
  });

  it("leaves out what a block does not know, instead of storing it", () => {
    const read = parseDoc(
      doc({ type: "paragraph", attrs: { onclick: "x()", id: "abcd1234" }, content: [text("a")] }),
    );
    expect(read.ok && read.json).toEqual(
      doc({ type: "paragraph", attrs: { id: "abcd1234" }, content: [text("a")] }),
    );
  });

  it("refuses a doc that is too large", () => {
    const many = Array.from({ length: DOC_LIMITS.blocks + 1 }, () => p(text("a")));
    expect(refused(doc(...many))).toBe("too_large");
    expect(refused(doc(...many.slice(1)))).toBeNull();
    expect(refused(doc(p(text("a".repeat(DOC_LIMITS.bytes)))))).toBe("too_large");
  });

  it("refuses blocks inside blocks without an end", () => {
    const inNotes = (depth: number) => {
      let block: object = p(text("a"));
      for (let i = 0; i < depth; i++) block = { type: "note", content: [block] };
      return doc(block);
    };
    expect(refused(inNotes(DOC_LIMITS.depth - 2))).toBeNull();
    expect(refused(inNotes(DOC_LIMITS.depth))).toBe("too_large");
    expect(refused(inNotes(20_000))).not.toBeNull();
  });
});

describe("what a doc holds", () => {
  const plan = doc(
    { type: "heading", attrs: { level: 2, id: "head0001" }, content: [text("Plan")] },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          attrs: { id: "item0001" },
          content: [
            p(text("Ask "), { type: "mention", attrs: { kind: "person", id: OTHER } }, text(" today")),
            {
              type: "bulletList",
              content: [{ type: "listItem", attrs: { id: "item0002" }, content: [p(text("Deep"))] }],
            },
          ],
        },
      ],
    },
    { type: "picture", attrs: { id: "pict0001", media: FILE, alt: "A shelf" } },
    { type: "docLink", attrs: { id: "link0001", doc: OTHER } },
    p(
      { type: "mention", attrs: { kind: "day", id: "2027-03-14" } },
      { type: "mention", attrs: { kind: "blog", id: FILE } },
    ),
    { type: "ideaList", attrs: { topic: "tips" } },
    { type: "tableView", attrs: { id: "view0001", table: OTHER, view: "board001" } },
  ) as DocJson;

  it("has words for the search, with days and without names", () => {
    expect(wordsOf(plan)).toBe("Plan\nAsk today\nDeep\nA shelf\n2027-03-14");
  });

  it("names what it needs from the Studio", () => {
    expect(refsIn(plan)).toEqual({
      people: [OTHER],
      docs: [OTHER],
      blog: [FILE],
      social: [],
      media: [FILE],
      tables: [OTHER],
      ideas: [{ app: null, month: null, topic: "tips" }],
    });
  });

  it("knows in which block somebody is mentioned", () => {
    expect(mentionsIn(plan)).toEqual([{ member: OTHER, block: "item0001" }]);
  });

  it("counts a line of a list as a block of its own", () => {
    expect(unitsOf(plan).map((u) => u.type)).toEqual([
      "heading",
      "listItem",
      "listItem",
      "picture",
      "docLink",
      "paragraph",
      "ideaList",
      "tableView",
    ]);
    expect(unitsOf(plan).find((u) => u.id === "item0001")?.words).toBe("Ask today");
  });
});
