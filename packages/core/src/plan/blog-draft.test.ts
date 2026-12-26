import { describe, expect, it } from "vitest";
import { parseBlogDraft } from "./blog-draft";

describe("parseBlogDraft", () => {
  it("splits the title, the description and the text", () => {
    expect(
      parseBlogDraft(
        "Title: Count stock before a sale\nDescription: Three checks to do the day before.\n\n## Start with the shelves\n\nCount them.",
      ),
    ).toEqual({
      title: "Count stock before a sale",
      description: "Three checks to do the day before.",
      body: "## Start with the shelves\n\nCount them.",
    });
  });

  it("reads bold labels, quotes and a code fence around the whole answer", () => {
    expect(
      parseBlogDraft('```markdown\n**Title:** "Count stock"\n**Description:** Do it early.\n\nText.\n```'),
    ).toEqual({ title: "Count stock", description: "Do it early.", body: "Text." });
  });

  it("takes a level 1 heading as the title when there is no title line, and leaves it out of the text", () => {
    expect(parseBlogDraft("# Count stock\n\nText.")).toEqual({
      title: "Count stock",
      description: "",
      body: "Text.",
    });
  });

  it("keeps everything as text when the answer has no labels", () => {
    expect(parseBlogDraft("Just a paragraph.\n\nTitle: is mentioned later.")).toEqual({
      title: "",
      description: "",
      body: "Just a paragraph.\n\nTitle: is mentioned later.",
    });
  });

  it("takes bold marks out of the title and description, which are plain text, and keeps them in the text", () => {
    expect(
      parseBlogDraft(
        "Title: **Year in review**: what people used\nDescription: The **three** features.\n\nA **bold** start.",
      ),
    ).toEqual({
      title: "Year in review: what people used",
      description: "The three features.",
      body: "A **bold** start.",
    });
  });
});
