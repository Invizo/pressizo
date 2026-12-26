// @vitest-environment jsdom
import axe from "axe-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Field } from "@studio/ui";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarkdownField } from "./markdown-field";

afterEach(cleanup);

function Harness({ initial = "", max }: { initial?: string; max?: number }) {
  const [text, setText] = useState(initial);
  return (
    <main>
      <Field id="t" label="Instructions" help="Help">
        <MarkdownField value={text} onChange={setText} maxLength={max} render={(md) => `<p>${md}</p>`} />
      </Field>
      <button onClick={() => setText("From a file")}>Fill</button>
    </main>
  );
}
const box = () => screen.getByLabelText("Instructions") as HTMLTextAreaElement;
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const tab = (name: string) => screen.getByRole("tab", { name });

describe("MarkdownField", () => {
  it("a button marks the selected words, and Undo takes it back", () => {
    render(<Harness initial="a big day" />);
    box().setSelectionRange(2, 5);
    press("Bold");
    expect(box().value).toBe("a **big** day");
    expect(document.activeElement).toBe(box());
    expect([box().selectionStart, box().selectionEnd]).toEqual([4, 7]);
    press("Undo");
    expect(box().value).toBe("a big day");
  });

  it("the shortcuts work in the text, and the link one does not reach the page", () => {
    const page = vi.fn();
    window.addEventListener("keydown", page);
    render(<Harness initial="docs" />);
    box().setSelectionRange(0, 4);
    fireEvent.keyDown(box(), { key: "k", ctrlKey: true });
    expect(box().value).toBe("[docs](https://)");
    expect(page).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "z", ctrlKey: true });
    expect(box().value).toBe("docs");
    window.removeEventListener("keydown", page);
  });

  it("Enter continues a list, but not while a word is being composed", () => {
    render(<Harness initial="- one" />);
    box().setSelectionRange(5, 5);
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    expect(box().value).toBe("- one");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("- one\n- ");
  });

  it("an address pasted over words makes a link", () => {
    render(<Harness initial="see docs" />);
    box().setSelectionRange(4, 8);
    fireEvent.paste(box(), { clipboardData: { getData: () => "https://example.com" } });
    expect(box().value).toBe("see [docs](https://example.com)");
  });

  it("a button never makes the text longer than allowed", () => {
    render(<Harness initial="docs" max={6} />);
    box().setSelectionRange(0, 4);
    press("Bold");
    expect(box().value).toBe("docs");
    press("Italic");
    expect(box().value).toBe("_docs_");
  });

  it("Preview shows the text formatted, and Write brings the same text back", async () => {
    const user = userEvent.setup();
    render(<Harness initial="Hello" />);
    const area = box();
    await user.click(tab("Preview"));
    expect(screen.getByRole("tabpanel", { name: "Preview" }).textContent).toBe("Hello");
    expect(screen.queryByRole("toolbar")).toBeNull();
    press("Fill");
    expect(screen.getByRole("tabpanel", { name: "Preview" }).textContent).toBe("From a file");
    await user.click(tab("Write"));
    expect(box()).toBe(area);
    expect(box().value).toBe("From a file");
  });

  it("the preview shortcut goes there and back and keeps the focus in the editor", () => {
    render(<Harness initial="Hello" />);
    box().focus();
    fireEvent.keyDown(box(), { key: "P", ctrlKey: true, shiftKey: true });
    const panel = screen.getByRole("tabpanel", { name: "Preview" });
    expect(document.activeElement).toBe(panel);
    fireEvent.keyDown(panel, { key: "P", ctrlKey: true, shiftKey: true });
    expect(document.activeElement).toBe(box());
  });

  it("says so when there is nothing to preview", async () => {
    render(<Harness />);
    await userEvent.setup().click(tab("Preview"));
    expect(screen.getByRole("tabpanel", { name: "Preview" }).textContent).toContain("Nothing to preview yet");
  });

  it("has no accessibility problems in either view", async () => {
    const problems = async () =>
      (
        await axe.run(document.body, {
          rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
        })
      ).violations.map((v) => v.id);
    render(<Harness initial="Hello" />);
    expect(await problems()).toEqual([]);
    await userEvent.setup().click(tab("Preview"));
    expect(await problems()).toEqual([]);
  });
});
