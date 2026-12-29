// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { ideaContent, IdeaEditor } from "./idea-editor";

beforeAll(() => {
  // jsdom has no layout, and the editor asks where the caret is on screen.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 } as DOMRect;
  Range.prototype.getBoundingClientRect = () => rect;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(cleanup);

function Harness({ initial = "" }: { initial?: string }) {
  const [text, setText] = useState(initial);
  return (
    <>
      <IdeaEditor id="i" label="Idea" value={text} onChange={setText} />
      <output data-testid="saved">{text}</output>
      <button onClick={() => setText("")}>Clear</button>
    </>
  );
}
const box = () => screen.findByRole("textbox", { name: "Idea" });

describe("how a saved idea opens in the editor", () => {
  it("opens Markdown the editor can write back as formatted text", () => {
    for (const text of ["Black Friday stock tips", "Some **bold**\n\n- one\n- two", "> A quote"])
      expect(ideaContent(text), text).toEqual({ content: text, contentType: "markdown" });
  });

  it("opens anything else as the characters that were typed", () => {
    expect(ideaContent("## launch")).toEqual({
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "## launch" }] }],
      },
      contentType: "json",
    });
  });
});

describe("IdeaEditor", () => {
  it("shows formatting instead of Markdown marks", async () => {
    render(<Harness initial={"Some **bold** text\n\n- one\n- two"} />);
    const el = await box();
    await waitFor(() => expect(el.querySelector("strong")?.textContent).toBe("bold"));
    expect(el.querySelectorAll("li")).toHaveLength(2);
    expect(el.textContent).not.toContain("**");
  });

  it("the list button makes a list that is saved as Markdown", async () => {
    render(<Harness initial="count first" />);
    await waitFor(async () => expect((await box()).textContent).toBe("count first"));
    fireEvent.click(screen.getByRole("button", { name: "Bulleted list" }));
    await waitFor(() => expect(screen.getByTestId("saved").textContent).toBe("- count first"));
    expect(screen.getByRole("button", { name: "Bulleted list" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("asks only for the address of a link in an idea, and for its options in a drafted post", async () => {
    render(<Harness />);
    await box();
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(screen.getByLabelText("Link address")).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    cleanup();
    render(<IdeaEditor id="p" label="Text" holds="post" value="" onChange={() => {}} />);
    await screen.findByRole("textbox", { name: "Text" });
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  });

  it("offers only what the plan can show: no headings, code or pictures", async () => {
    render(<Harness />);
    await box();
    const bar = screen.getByRole("toolbar", { name: "Idea formatting" });
    expect([...bar.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual([
      "Bold",
      "Italic",
      "Link",
      "Bulleted list",
      "Numbered list",
      "Quote",
    ]);
  });

  it("empties when the form is cleared after a save", async () => {
    render(<Harness initial="count first" />);
    await waitFor(async () => expect((await box()).textContent).toBe("count first"));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(async () => expect((await box()).textContent).toBe(""));
  });
});
