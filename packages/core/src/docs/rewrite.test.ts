import { describe, expect, it } from "vitest";
import { docToMarkdown, type NameLookup } from "./markdown";
import { rewriteDoc } from "./rewrite";
import { parseDoc, type DocBlock, type DocJson } from "./schema";

const DOC = "0b5f6a52-6f0c-4b9a-9a55-0f7a3c1d2e3f";
const names: NameLookup = { doc: () => "Brief (new)", person: () => "Grace" };
const t = (text: string): DocBlock => ({ type: "text", text });
const p = (id: string, ...content: DocBlock[]): DocBlock => ({ type: "paragraph", attrs: { id }, content });
const item = (id: string, text: string): DocBlock => ({
  type: "listItem",
  attrs: { id },
  content: [{ type: "paragraph", content: [t(text)] }],
});
const doc = (...content: DocBlock[]): DocJson => ({ type: "doc", content });
const asText = (d: DocJson) => docToMarkdown(d, { for: "tool", names }).markdown;
const rewrite = (d: DocJson, change: (text: string) => string) => {
  const out = rewriteDoc(d, change(asText(d)), names);
  expect(parseDoc(out).ok).toBe(true);
  return out.content;
};

const mention: DocBlock = { type: "mention", attrs: { kind: "person", id: DOC } };
const toggle: DocBlock = {
  type: "toggle",
  attrs: { id: "toggle0001" },
  content: [{ type: "toggleTitle", content: [t("More")] }, p("inside0001", t("Hidden line"))],
};
const note: DocBlock = {
  type: "note",
  attrs: { id: "note000001" },
  content: [p("innote0001", t("Only a draft"))],
};
const card: DocBlock = { type: "docLink", attrs: { id: "card000001", doc: DOC } };
const ideas: DocBlock = {
  type: "ideaList",
  attrs: { id: "ideas00001", app: "gridora", month: null, topic: null },
};

describe("a text that a tool sends back", () => {
  it("leaves every block as it is when nothing was changed", () => {
    const all = doc(
      p("para000001", t("For "), mention),
      { type: "bulletList", content: [item("item000001", "one"), item("item000002", "two")] },
      toggle,
      note,
      card,
      ideas,
      p("para000002", t("End")),
    );
    expect(rewrite(all, (text) => text)).toEqual(all.content);
  });

  it("changes one line and keeps the others with their comments, mentions and cards", () => {
    const before = doc(p("para000001", t("For "), mention), p("para000002", t("Draft on Tuesday")), card);
    const after = rewrite(before, (text) => text.replace("Tuesday", "Friday"));
    expect(after).toEqual([before.content[0], p("para000002", t("Draft on Friday")), card]);
  });

  it("puts a new line between two old ones", () => {
    const before = doc(p("para000001", t("One")), toggle, p("para000003", t("Three")));
    const after = rewrite(before, (text) => text.replace("\n\nThree", "\n\nTwo\n\nThree"));
    expect(after).toEqual([
      before.content[0],
      toggle,
      { type: "paragraph", content: [t("Two")] },
      before.content[2],
    ]);
  });

  it("changes one item of a list and keeps the others", () => {
    const before = doc({
      type: "bulletList",
      content: [item("item000001", "one"), item("item000002", "two"), item("item000003", "three")],
    });
    const [list] = rewrite(before, (text) => text.replace("two", "2").replace("- three", "- three\n- four"));
    expect(list!.content!.map((i) => i.attrs?.id)).toEqual([
      "item000001",
      "item000002",
      "item000003",
      undefined,
    ]);
    expect(list!.content![1]).toEqual(item("item000002", "2"));
  });

  it("changes the words in a note, which stays a note", () => {
    const [after] = rewrite(doc(note), (text) => text.replace("Only a draft", "Agreed"));
    expect(after).toEqual({ ...note, content: [p("innote0001", t("Agreed"))] });
  });

  it("takes out what the new text does not have", () => {
    const before = doc(p("para000001", t("One")), ideas, p("para000002", t("Two")));
    expect(rewrite(before, (text) => text.replace(/^\[Ideas.*$/m, ""))).toEqual([
      before.content[0],
      before.content[2],
    ]);
    expect(rewrite(before, () => "")).toEqual([{ type: "paragraph" }]);
  });

  it("changes the words in a toggle, which stays one, and a mention in the changed line", () => {
    const [after] = rewrite(doc(toggle), (text) => text.replace("Hidden line", "Open line"));
    expect(after).toEqual({ ...toggle, content: [toggle.content![0], p("inside0001", t("Open line"))] });
    const [line] = rewrite(doc(p("para000001", t("For "), mention)), (text) => text.replace("For", "From"));
    expect(line).toEqual(p("para000001", t("From "), mention));
  });
});
