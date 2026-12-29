import { expect, it } from "vitest";
import { docToMarkdown, markdownToDoc } from "./markdown";
import { rewriteDoc } from "./rewrite";
import { parseDoc, type DocBlock, type DocJson } from "./schema";

// Made-up docs with everything a doc can hold and with words that look like Markdown. A tool that reads one and sends
// the same text back must change nothing, or comments and mentions would get lost.

const ID = "0b5f6a52-6f0c-4b9a-9a55-0f7a3c1d2e3f";
const names = { person: () => "Ben [x]", doc: () => "T <b>", post: () => null };
const WORDS = [
  "one",
  "[!NOTE]",
  "<details>",
  "</details>",
  "- x",
  "1. y",
  "@Ben",
  "a|b",
  "*s*",
  "[x](y)",
  "> q",
  "# h",
];

let seed = 7;
const chance = () => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff;
const oneOf = <T>(list: readonly T[]) => list[Math.floor(chance() * list.length)]!;
const some = <T>(most: number, make: (i: number) => T) =>
  Array.from({ length: 1 + Math.floor(chance() * most) }, (_, i) => make(i));
let blocks = 0;
const id = () => ({ id: `block${String(blocks++).padStart(5, "0")}` });

const inline = (): DocBlock[] =>
  some(3, (i) =>
    i % 2 === 1
      ? {
          type: "mention",
          attrs: oneOf([
            { kind: "person", id: ID },
            { kind: "day", id: "2027-01-02" },
            { kind: "doc", id: ID },
            { kind: "blog", id: ID },
          ]),
        }
      : {
          type: "text",
          text: `${oneOf(WORDS)} ${oneOf(WORDS)}`,
          ...(chance() < 0.2 ? { marks: [{ type: oneOf(["bold", "italic", "strike"]) }] } : {}),
        },
  );
const line = (): DocBlock => ({ type: "paragraph", content: inline() });
const item = (type: string, depth: number, attrs = {}): DocBlock => ({
  type,
  attrs: { ...id(), ...attrs },
  content: [line(), ...(chance() < 0.4 && depth < 2 ? [block(depth + 1)] : [])],
});
const inside = (depth: number) => some(2, () => (depth > 2 ? { ...line(), attrs: id() } : block(depth + 1)));

function block(depth: number): DocBlock {
  return oneOf<() => DocBlock>([
    () => ({ ...line(), attrs: id() }),
    () => ({ type: "heading", attrs: { ...id(), level: 2 }, content: inline() }),
    () => ({ type: "bulletList", content: some(3, () => item("listItem", depth)) }),
    () => ({ type: "orderedList", attrs: { start: 1 }, content: some(3, () => item("listItem", depth)) }),
    () => ({
      type: "taskList",
      content: some(3, () => item("taskItem", depth, { checked: chance() < 0.5 })),
    }),
    () => ({ type: "note", attrs: id(), content: inside(depth) }),
    () => ({ type: "blockquote", attrs: id(), content: inside(depth) }),
    () => ({
      type: "toggle",
      attrs: id(),
      content: [{ type: "toggleTitle", content: inline() }, ...inside(depth)],
    }),
    () => ({ type: "docLink", attrs: { ...id(), doc: ID } }),
    () => ({ type: "postLink", attrs: { ...id(), kind: "social", post: ID } }),
    () => ({ type: "ideaList", attrs: { ...id(), app: "a b&c" } }),
    () => ({
      type: "tableView",
      attrs: { ...id(), table: ID, ...(chance() < 0.5 ? { view: "k3v9x2ab" } : {}) },
    }),
    () => ({ type: "horizontalRule", attrs: id() }),
    () => ({ type: "picture", attrs: { ...id(), media: ID, alt: "x [y]" } }),
  ])();
}

it("gives back the same doc for the same text, whatever is in it", () => {
  for (let round = 0; round < 800; round++) {
    const doc: DocJson = { type: "doc", content: some(5, () => block(0)) };
    expect(parseDoc(doc).ok).toBe(true);
    const { markdown } = docToMarkdown(doc, { for: "tool", names });
    expect(parseDoc(markdownToDoc(markdown, { studio: true })).ok, markdown).toBe(true);
    expect(rewriteDoc(doc, markdown, names), markdown).toEqual(doc);
  }
});
