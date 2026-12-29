import { describe, expect, it } from "vitest";
import { docToMarkdown, markdownToDoc, type NameLookup } from "./markdown";
import { parseDoc, type DocJson } from "./schema";
import { STUDIO_TEMPLATES } from "./templates-text";

const FILE = "0b5f6a52-6f0c-4b9a-9a55-0f7a3c1d2e3f";
const t = (text: string, ...marks: string[]) => ({
  type: "text",
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: object[]) => ({ type: "paragraph", ...(content.length ? { content } : {}) });
const doc = (...content: object[]) => ({ type: "doc", content }) as DocJson;
const copy = (d: DocJson, names?: NameLookup) =>
  docToMarkdown(d, { for: "copy", ...(names ? { names } : {}) }).markdown;

const rich = `## Plan

First line with **bold**, *italic*, ~~out~~ and [a link](https://example.com/a).

- one
- two
  - deeper
    1. third level

3. three
4. four

- [ ] open
- [x] done

> said by somebody

---

| Name | Count |
| --- | --- |
| Shelf | 4 |

### Smaller`;

describe("Markdown", () => {
  it("goes in and comes out the same", () => {
    const read = markdownToDoc(rich);
    expect(parseDoc(read).ok).toBe(true);
    expect(copy(read)).toBe(rich);
  });

  it("keeps signs that are only text as text", () => {
    const words = [
      "1. not a list",
      "# no heading",
      "- no list",
      "a * b * c _d_ [x](y) `z` <b> | \\",
      "> no quote",
      "+ plus",
    ];
    for (const text of words) {
      const read = markdownToDoc(copy(doc(p(t(text)))));
      expect(read.content, text).toEqual([p(t(text))]);
    }
  });

  it("never brings a script, a foreign picture or raw HTML into a doc", () => {
    const read = markdownToDoc(
      "<script>x</script>\n\n[a](javascript:alert(1)) ![shelf](https://example.com/a.png)",
    );
    expect(parseDoc(read).ok).toBe(true);
    expect(JSON.stringify(read)).not.toMatch(/"href":"javascript|"picture"/);
    expect(markdownToDoc("").content).toEqual([p()]);
  });

  it("writes names as text, and nothing the reader may not see", () => {
    const names: NameLookup = {
      person: () => "Ben",
      doc: (id) => (id === FILE ? "Brand voice" : null),
      post: () => null,
    };
    const d = doc(
      p(t("Ask "), { type: "mention", attrs: { kind: "person", id: FILE } }, t(" by "), {
        type: "mention",
        attrs: { kind: "day", id: "2027-03-14" },
      }),
      { type: "docLink", attrs: { doc: FILE } },
      { type: "postLink", attrs: { kind: "blog", post: FILE } },
    );
    expect(copy(d, names)).toBe("Ask Ben by 14 March 2027\n\nBrand voice");
    expect(copy(d)).toBe("Ask somebody by 14 March 2027");
  });
});

describe("the Markdown a tool reads and writes", () => {
  const names: NameLookup = { person: () => "Ben", doc: () => "Brand voice", post: () => "Ten tips" };
  const all = doc(
    p(
      t("Ask "),
      { type: "mention", attrs: { kind: "person", id: FILE } },
      t(" by "),
      { type: "mention", attrs: { kind: "day", id: "2027-03-14" } },
      t(" about "),
      { type: "mention", attrs: { kind: "doc", id: FILE } },
    ),
    { type: "note", content: [p(t("Mind this")), p(t("and that"))] },
    {
      type: "toggle",
      content: [
        { type: "toggleTitle", content: [t("More "), t("here", "bold")] },
        p(t("inside")),
        { type: "toggle", content: [{ type: "toggleTitle", content: [t("Deeper")] }, p(t("last"))] },
      ],
    },
    { type: "docLink", attrs: { doc: FILE } },
    { type: "postLink", attrs: { kind: "blog", post: FILE } },
    { type: "postLink", attrs: { kind: "social", post: FILE } },
    { type: "ideaList", attrs: { app: "gridora", month: "2027-03" } },
    { type: "tableView", attrs: { table: FILE } },
    { type: "tableView", attrs: { table: FILE, view: "k3v9x2ab" } },
    { type: "picture", attrs: { media: FILE, alt: "A shelf" } },
  );
  const written = `Ask [@Ben](person:${FILE}) by [@14 March 2027](day:2027-03-14) about [@Brand voice](/docs/${FILE})

> [!NOTE]
> Mind this
>
> and that

<details>
<summary>More **here**</summary>

inside

<details>
<summary>Deeper</summary>

last

</details>

</details>

[Brand voice](/docs/${FILE})

[Ten tips](/posts/${FILE})

[Ten tips](/compose?post=${FILE})

[Ideas of the content plan](/plan?app=gridora&month=2027-03)

[Brand voice](/docs/${FILE}?view=first)

[Brand voice](/docs/${FILE}?view=k3v9x2ab)

![A shelf](/api/media/${FILE}/file)`;

  it("has everything of a doc, and comes back as the same doc", () => {
    expect(docToMarkdown(all, { for: "tool", names }).markdown).toBe(written);
    const read = markdownToDoc(written, { studio: true });
    expect(parseDoc(read).ok).toBe(true);
    expect(read).toEqual(all);
  });

  it("makes a card only of a link that stands alone, and a mention only of one with an @", () => {
    const read = markdownToDoc(`See [the guide](/docs/${FILE}).\n\n- [Guide](/docs/${FILE})`, {
      studio: true,
    });
    expect(JSON.stringify(read)).not.toMatch(/docLink|mention/);
    expect(parseDoc(read).ok).toBe(true);
  });

  it("leaves what is wrong as text: an open toggle, a day that does not exist, a person without a number", () => {
    const read = markdownToDoc(
      "<details>\n<summary>Open</summary>\n\nx\n\n[@Ben](person:7) [@Soon](day:2027-02-31)",
      { studio: true },
    );
    expect(parseDoc(read).ok).toBe(true);
    expect(JSON.stringify(read)).not.toMatch(/toggle|mention|person:/);
    expect(JSON.stringify(read)).toContain("@Ben");
  });

  it("does nothing special for text that somebody pastes", () => {
    const read = markdownToDoc(`[!NOTE] x\n\n[@Ben](person:${FILE})`);
    expect(JSON.stringify(read)).not.toMatch(/"note"|mention/);
  });
});

describe("a blog draft from a doc", () => {
  const all = doc(
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p(t("Count"))] }] },
    { type: "toggle", content: [{ type: "toggleTitle", content: [t("More")] }, p(t("inside"))] },
    { type: "note", content: [p(t("Mind this"))] },
    { type: "horizontalRule" },
    p(t("out", "strike")),
    { type: "picture", attrs: { media: FILE, alt: "A shelf" } },
    { type: "ideaList", attrs: { topic: "tips" } },
  );

  it("names what a post cannot have, before it is made", () => {
    expect(docToMarkdown(all, { for: "post" }).changed).toEqual([
      "to_dos",
      "toggles",
      "notes",
      "lines",
      "crossed_out",
      "pictures",
      "studio_blocks",
    ]);
    expect(docToMarkdown(doc(p(t("plain", "bold"))), { for: "post" }).changed).toEqual([]);
  });

  it("keeps the words of all of it, and pictures that have an address on the site", () => {
    const made = docToMarkdown(all, { for: "post", picture: () => "/blog/app/shelf.webp" });
    expect(made.markdown).toBe(
      "- Count\n\n**More**\n\ninside\n\n> Mind this\n\nout\n\n![A shelf](/blog/app/shelf.webp)",
    );
    expect(made.changed).not.toContain("pictures");
  });
});

it("brings four templates that a doc can hold", () => {
  expect(STUDIO_TEMPLATES.map((x) => x.title)).toEqual([
    "Brief for a post",
    "Meeting notes",
    "Campaign plan",
    "Brand voice",
  ]);
  for (const template of STUDIO_TEMPLATES) expect(parseDoc(template.body()).ok, template.title).toBe(true);
});
