// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BodyEditor } from "./rich-editor";

// jsdom has no layout; ProseMirror asks for rectangles when it scrolls the selection into view.
const rects = { getClientRects: () => [], getBoundingClientRect: () => new DOMRect() };
Object.assign(Range.prototype, rects);
Object.assign(Text.prototype, rects);

afterEach(cleanup);

function Harness({
  initial,
  readOnly = false,
  onChange,
}: {
  initial: string;
  readOnly?: boolean;
  onChange?: (md: string) => void;
}) {
  const [body, setBody] = useState(initial);
  return (
    <BodyEditor
      site={null}
      value={body}
      readOnly={readOnly}
      app="example-app"
      csrfToken="test"
      images={[]}
      onImagesChange={() => {}}
      onChange={(md) => {
        setBody(md);
        onChange?.(md);
      }}
    />
  );
}

const tiptap = (): Editor => {
  const dom = document.querySelector(".ProseMirror") as (HTMLElement & { editor: Editor }) | null;
  if (!dom) throw new Error("editor not mounted");
  return dom.editor;
};

describe("BodyEditor", () => {
  it("opens supported text visually and does not report a change until the member edits", async () => {
    const onChange = vi.fn();
    render(<Harness initial={"## Section\n\nSome **bold** text."} onChange={onChange} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    expect(screen.getByTestId("body-editor").dataset.mode).toBe("visual");
    expect(document.querySelector(".ProseMirror h2")?.textContent).toBe("Section");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("mode-note")).toBeNull();
  });

  it("opens unsupported syntax in Markdown mode with the text exactly as stored", () => {
    const body = "Some <kbd>raw</kbd> text\n\n---\n\nEnd";
    const onChange = vi.fn();
    render(<Harness initial={body} onChange={onChange} />);
    expect(screen.getByTestId("body-editor").dataset.mode).toBe("markdown");
    expect(screen.getByTestId("mode-note").textContent).toMatch(/Markdown mode/);
    expect((screen.getByRole("textbox", { name: "Post text" }) as HTMLTextAreaElement).value).toBe(body);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows a table, and its button turns into the menu for it while the caret is inside", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial={"Text\n\n|a|b|\n|-|-|\n|1|2|"} onChange={onChange} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror td")?.textContent).toBe("1"));
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      tiptap().commands.setTextSelection(tiptap().state.doc.content.size - 4);
    });
    const button = await screen.findByRole("button", { name: "Edit table" });
    // What a cell cannot hold is not offered.
    for (const name of ["H2 heading", "Bulleted list", "Quote", "Insert image"])
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    await user.click(button);
    await user.click(await screen.findByRole("menuitem", { name: "Add row below" }));
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith("Text\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n|  |  |"),
    );
  });

  it("inserts a table in both modes", async () => {
    const onChange = vi.fn();
    render(<Harness initial={"Text"} onChange={onChange} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Insert table" }));
    expect(document.querySelectorAll(".ProseMirror th").length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    fireEvent.click(screen.getByRole("button", { name: "Insert table" }));
    expect(onChange.mock.lastCall![0]).toContain("| Column 1 | Column 2 |");
  });

  it("refuses to switch to visual mode when that would change the text", () => {
    render(<Harness initial={"Some ~~gone~~ text"} />);
    fireEvent.click(screen.getByRole("button", { name: "Visual" }));
    expect(screen.getByTestId("body-editor").dataset.mode).toBe("markdown");
    expect(screen.getByTestId("mode-note").textContent).toMatch(/cannot show this text/);
  });

  it("writes a bolded word as double asterisks in Markdown mode", async () => {
    render(<Harness initial={"A word here"} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    act(() => {
      tiptap().commands.selectAll();
    });
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    const area = screen.getByRole("textbox", { name: "Post text" }) as HTMLTextAreaElement;
    expect(area.value).toBe("**A word here**");
  });

  it("is read only with no toolbar when the member cannot write", async () => {
    render(<Harness initial={"Read me"} readOnly />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    expect(document.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("false");
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("refuses a pasted image and says to upload it", async () => {
    const onChange = vi.fn();
    render(<Harness initial={"Text"} onChange={onChange} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    const target = document.querySelector(".ProseMirror") as HTMLElement;
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const file = new File(["x"], "a.png", { type: "image/png" });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [file], getData: () => "", types: ["Files"], items: [] },
    });
    act(() => {
      target.dispatchEvent(event);
    });
    await waitFor(() => expect(screen.getByTestId("editor-notice").textContent).toMatch(/file library/));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps the front matter fields out of the editing area", async () => {
    render(<Harness initial={"Only body text"} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    expect(document.querySelector(".ProseMirror")?.textContent).toBe("Only body text");
    expect(screen.queryByLabelText(/^title$/i)).toBeNull();
  });

  it("writes an inserted library image as Markdown with its alt text and a site address", async () => {
    render(<Harness initial={"Intro"} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    act(() => {
      tiptap()
        .chain()
        .focus("end")
        .setImage({ src: "/blog/example-app/chart-1a2b3c4d.png", alt: "A chart" })
        .run();
    });
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    const area = screen.getByRole("textbox", { name: "Post text" }) as HTMLTextAreaElement;
    expect(area.value).toContain("![A chart](/blog/example-app/chart-1a2b3c4d.png)");
  });
});

describe("the options of a link", () => {
  const TEXT = 'Buy <a href="https://example.com" rel="nofollow">this one</a> today.';
  const open = async (initial: string, words: string) => {
    const onChange = vi.fn();
    render(<Harness initial={initial} onChange={onChange} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    const editor = tiptap();
    let from = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes(words)) from = pos + node.text!.indexOf(words);
    });
    act(() => void editor.commands.setTextSelection({ from, to: from + words.length }));
    await userEvent.click(screen.getByRole("button", { name: "Link" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Link address")));
    return { onChange, written: () => onChange.mock.lastCall?.[0] as string };
  };
  const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
  const ticked = () =>
    screen.getAllByRole<HTMLInputElement>("checkbox").map((b) => [b.labels![0]!.textContent, b.checked]);

  it("are all off for a new link, which stays plain Markdown", async () => {
    const { written } = await open("Buy this one today.", "this one");
    expect(ticked()).toEqual([
      ["Open in a new tab", false],
      ["Nofollow", false],
      ["Sponsored", false],
      ["UGC", false],
    ]);
    const address = screen.getByLabelText("Link address");
    await userEvent.clear(address);
    await userEvent.type(address, "https://example.com{Enter}");
    expect(written()).toBe("Buy [this one](https://example.com) today.");
  });

  it("are written with the link", async () => {
    const { written } = await open("Buy this one today.", "this one");
    const address = screen.getByLabelText("Link address");
    await userEvent.clear(address);
    await userEvent.type(address, "https://example.com");
    await userEvent.click(box("Open in a new tab"));
    await userEvent.click(box("Sponsored"));
    await userEvent.click(screen.getByRole("button", { name: "Apply link" }));
    expect(written()).toBe(
      'Buy <a href="https://example.com" target="_blank" rel="noopener sponsored">this one</a> today.',
    );
  });

  it("are filled in for a link that has them, and can be taken off", async () => {
    const { written } = await open(TEXT, "this one");
    expect(ticked().filter(([, on]) => on)).toEqual([["Nofollow", true]]);
    await userEvent.click(box("Nofollow"));
    await userEvent.click(screen.getByRole("button", { name: "Apply link" }));
    expect(written()).toBe("Buy [this one](https://example.com) today.");
  });

  it("go with the address when nothing is selected", async () => {
    const { written } = await open("Buy ", "");
    const address = screen.getByLabelText("Link address");
    await userEvent.clear(address);
    await userEvent.type(address, "https://example.com");
    await userEvent.click(box("UGC"));
    await userEvent.click(screen.getByRole("button", { name: "Apply link" }));
    expect(written()).toContain('<a href="https://example.com" rel="ugc">https://example.com</a>');
  });

  it("go with the link when it is removed", async () => {
    const { written } = await open(TEXT, "this one");
    await userEvent.click(screen.getByRole("button", { name: "Remove link" }));
    expect(written()).toBe("Buy this one today.");
  });

  it("stay as chosen when the address is no link", async () => {
    const { onChange } = await open("Buy this one today.", "this one");
    await userEvent.click(box("UGC"));
    const address = screen.getByLabelText("Link address");
    await userEvent.clear(address);
    await userEvent.type(address, "javascript:alert(1){Enter}");
    const problem = screen.getByRole("alert");
    expect(address.getAttribute("aria-describedby")).toBe(problem.id);
    expect(box("UGC").checked).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("are applied with Enter from any of them", async () => {
    const { written } = await open(TEXT, "this one");
    box("Sponsored").focus();
    await userEvent.keyboard(" {Enter}");
    expect(written()).toBe('Buy <a href="https://example.com" rel="nofollow sponsored">this one</a> today.');
    expect(screen.queryByLabelText("Link address")).toBeNull();
  });

  it("close with Escape from any of them", async () => {
    await open(TEXT, "this one");
    box("Sponsored").focus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByLabelText("Link address")).toBeNull();
  });

  it("do not come along with a link pasted from another page, but with one from here", async () => {
    render(<Harness initial={TEXT} />);
    await waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
    const editor = tiptap();
    const here = editor.getHTML();
    const paste = (html: string) => {
      act(() => void editor.commands.setContent(html));
      return editor.getMarkdown();
    };
    expect(paste('<p><a href="https://example.com" target="_blank" rel="nofollow ugc">there</a></p>')).toBe(
      "[there](https://example.com)",
    );
    expect(paste(here)).toBe(TEXT);
  });
});
