import { describe, expect, it } from "vitest";
import { REGISTRY_SITE } from "@studio/core/testing/site";
import { parsePost as parse, serializePost as serialize, type PostFile } from "./frontmatter";

// The site an installation in use has. Sites that keep what the Studio does not know: frontmatter-keep.test.ts
const serializePost = (post: PostFile) => serialize(post, REGISTRY_SITE);
const parsePost = (text: string) => parse(text, REGISTRY_SITE);

const base: PostFile = {
  title: "Sync stock levels",
  description: "How Gridora keeps stock in step with Airtable.",
  date: "2027-01-10",
  draft: true,
  body: "First paragraph.\n\n## A heading\n\nText with **bold** and a [link](https://example.com).\n",
};

describe("serializePost", () => {
  it("writes the six site fields in a fixed order and the body after a blank line", () => {
    expect(serializePost({ ...base, cover: "/blog/gridora/cover.jpg", coverAlt: "A grid of products" })).toBe(
      [
        "---",
        "title: Sync stock levels",
        "description: How Gridora keeps stock in step with Airtable.",
        "date: 2027-01-10",
        "draft: true",
        "cover: /blog/gridora/cover.jpg",
        "coverAlt: A grid of products",
        "---",
        "",
        base.body,
      ].join("\n"),
    );
  });

  it("leaves out cover and coverAlt when there is none", () => {
    const text = serializePost(base);
    expect(text).not.toContain("cover");
    expect(text.split("---")[1]).toBe(
      "\ntitle: Sync stock levels\ndescription: How Gridora keeps stock in step with Airtable.\ndate: 2027-01-10\ndraft: true\n",
    );
  });

  it("never writes Studio-only fields, even when they are passed in", () => {
    const text = serializePost({
      ...base,
      seoTitle: "Better title",
      tags: ["stock", "sync"],
      canonicalUrl: "https://example.com/x",
      status: "hidden",
      authorName: "Writer",
      reviewNote: "check this",
      scheduledAt: "2027-02-01T09:00:00Z",
    } as PostFile);
    const front = text.split("---")[1]!;
    for (const word of [
      "seo",
      "tags",
      "canonical",
      "status",
      "author",
      "review",
      "scheduled",
      "Better title",
    ])
      expect(front.toLowerCase()).not.toContain(word.toLowerCase());
    expect(Object.keys(parsePostOrThrow(text)).sort()).toEqual(
      ["body", "date", "description", "draft", "title"].sort(),
    );
  });

  it("quotes values that YAML would misread", () => {
    const tricky: PostFile = {
      ...base,
      title: 'Why "quotes": colons, # hashes & more',
      description: "yes",
      cover: "/blog/gridora/a b.jpg",
      coverAlt: "- starts with a dash",
    };
    const back = parsePostOrThrow(serializePost(tricky));
    expect(back).toMatchObject({ title: tricky.title, description: "yes", coverAlt: "- starts with a dash" });
    expect(back.cover).toBe("/blog/gridora/a b.jpg");
  });

  it("quotes text a YAML 1.1 reader would turn into a date or a boolean, so the site's parser keeps it as text", () => {
    const text = serializePost({ ...base, title: "yes", description: "2027-01-10" });
    expect(text).toMatch(/^title: ["']yes["']$/m);
    expect(text).toMatch(/^description: ["']2027-01-10["']$/m);
    expect(text).toMatch(/^date: 2027-01-10$/m);
  });

  it("does not fold a long description over several lines", () => {
    const description = "word ".repeat(31).trim();
    const text = serializePost({ ...base, description });
    expect(text.split("\n").filter((l) => l.startsWith("description:"))).toHaveLength(1);
    expect(parsePostOrThrow(text).description).toBe(description);
  });
});

function parsePostOrThrow(text: string): PostFile {
  const r = parsePost(text);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.post;
}

describe("round trip", () => {
  const samples: PostFile[] = [
    base,
    { ...base, draft: false, cover: "/blog/gridora/c.png", coverAlt: "Alt text" },
    { ...base, title: "Ünïcode título 日本語", description: "Tagline: with – punctuation", body: "Body\n" },
    { ...base, body: "---\nA rule above is not frontmatter.\n---\n\nmore\n" },
    { ...base, body: "" },
    { ...base, title: "true", description: "123" },
    { ...base, title: "null", description: "2027-01-10" },
  ];
  it.each(samples.map((s, i) => [i, s] as const))("sample %i comes back unchanged", (_i, sample) => {
    const text = serializePost(sample);
    const post = parsePostOrThrow(text);
    expect(post).toEqual(sample);
    expect(serializePost(post)).toBe(text);
  });
});

describe("parsePost on files written elsewhere", () => {
  it("reads a post saved by Pages CMS: empty cover fields are no cover, missing draft is false, a timestamp date is a day", () => {
    const text = `---\ntitle: "Hello"\ndescription: A line\ndate: 2026-11-12T09:30:00.000Z\ncover: ""\ncoverAlt: ""\n---\nBody here\n`;
    const r = parsePost(text);
    expect(r).toEqual({
      ok: true,
      post: { title: "Hello", description: "A line", date: "2026-11-12", draft: false, body: "Body here\n" },
      frontMatter: text.slice(0, text.indexOf("Body")),
      ignoredFields: [],
    });
  });

  it("reports fields the site schema does not have, without keeping them", () => {
    const r = parsePost(
      `---\ntitle: T\ndescription: D\ndate: 2026-01-02\ndraft: false\ntags: [a]\nauthor: X\n---\n\nB\n`,
    );
    expect(r.ok && r.ignoredFields).toEqual(["tags", "author"]);
    expect(r.ok && Object.keys(r.post)).not.toContain("tags");
  });

  it("handles Windows line endings and a trimmed title", () => {
    const r = parsePost(
      "---\r\ntitle:   Spaced  \r\ndescription: D\r\ndate: 2026-01-02\r\ndraft: true\r\n---\r\n\r\nBody\r\n",
    );
    expect(r.ok && r.post.title).toBe("Spaced");
    expect(r.ok && r.post.draft).toBe(true);
  });

  it.each([
    ["no frontmatter", "Just text\n", /frontmatter/i],
    ["unclosed frontmatter", "---\ntitle: T\n", /frontmatter/i],
    ["broken yaml", "---\ntitle: [unclosed\n---\nB", /yaml|read/i],
    ["missing title", "---\ndescription: D\ndate: 2026-01-02\n---\nB", /title/i],
    ["empty description", "---\ntitle: T\ndescription: ''\ndate: 2026-01-02\n---\nB", /description/i],
    [
      "description too long",
      `---\ntitle: T\ndescription: ${"x".repeat(161)}\ndate: 2026-01-02\n---\nB`,
      /160/,
    ],
    ["bad date", "---\ntitle: T\ndescription: D\ndate: soon\n---\nB", /date/i],
    [
      "draft not a boolean",
      "---\ntitle: T\ndescription: D\ndate: 2026-01-02\ndraft: maybe\n---\nB",
      /draft/i,
    ],
  ])("refuses %s with a plain reason", (_name, text, reason) => {
    const r = parsePost(text);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors.join(" ")).toMatch(reason);
  });
});
