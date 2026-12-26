// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { PlainTextField } from "./plain-text-field";

afterEach(cleanup);

function Harness({ initial = "" }: { initial?: string }) {
  const [text, setText] = useState(initial);
  return (
    <>
      <label htmlFor="t">Post text</label>
      <PlainTextField id="t" value={text} onChange={setText} toolbarLabel="Writing tools" />
      <output data-testid="preview">{text}</output>
    </>
  );
}

const paste = (el: HTMLElement, data: Record<string, string>) =>
  fireEvent.paste(el, { clipboardData: { getData: (k: string) => data[k] ?? "" } });

describe("PlainTextField", () => {
  it("keeps only the plain text of bold, linked pasted content", () => {
    render(<Harness />);
    const box = screen.getByLabelText("Post text") as HTMLTextAreaElement;
    paste(box, {
      "text/html": '<p>Read <b>this</b> <a href="https://example.com">guide</a></p>',
      "text/plain": "Read this guide\r\nSecond\u00a0line",
    });
    expect(box.value).toBe("Read this guide\nSecond line");
    expect(screen.getByTestId("preview").textContent).toBe(box.value);
  });

  it("inserts pasted text at the caret and replaces a selection", () => {
    render(<Harness initial="Hello world" />);
    const box = screen.getByLabelText("Post text") as HTMLTextAreaElement;
    box.setSelectionRange(6, 11);
    paste(box, { "text/plain": "there" });
    expect(box.value).toBe("Hello there");
  });

  it("cleans typed or dropped text too and keeps line breaks", () => {
    render(<Harness />);
    const box = screen.getByLabelText("Post text") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "a\r\nb\u200bc" } });
    expect(box.value).toBe("a\nbc");
  });
});

describe("the toolbar above the post text", () => {
  const box = () => screen.getByLabelText("Post text") as HTMLTextAreaElement;
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("makes a list of the selected lines and takes it back with Undo", () => {
    render(<Harness initial={"count\nlabel"} />);
    box().setSelectionRange(0, 11);
    press("Bulleted list");
    expect(box().value).toBe("• count\n• label");
    expect(screen.getByTestId("preview").textContent).toBe(box().value);
    press("Undo");
    expect(box().value).toBe("count\nlabel");
    press("Redo");
    expect(box().value).toBe("• count\n• label");
  });

  it("Enter continues a numbered list, and ends it on an empty item", () => {
    render(<Harness initial="1. count" />);
    box().setSelectionRange(8, 8);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("1. count\n2. ");
    expect(box().selectionStart).toBe(12);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("1. count\n");
  });

  it("puts a named emoji at the caret, and Escape closes the list and goes back to the text", () => {
    render(<Harness initial="Sale  today" />);
    box().setSelectionRange(5, 5);
    expect(screen.queryByRole("button", { name: "Party" })).toBeNull();
    press("Emoji");
    expect(screen.getByRole("button", { name: "Emoji" }).getAttribute("aria-expanded")).toBe("true");
    press("Party");
    expect(box().value).toBe("Sale \u{1F389} today");
    fireEvent.keyDown(screen.getByRole("button", { name: "Party" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Party" })).toBeNull();
    expect(document.activeElement).toBe(box());
  });

  it("the keyboard shortcut takes back typing, a paste and a change from outside", () => {
    render(<Harness initial="Hello" />);
    paste(box(), { "text/plain": " there" });
    fireEvent.change(box(), { target: { value: "A rewritten text" } });
    fireEvent.keyDown(box(), { key: "z", metaKey: true });
    fireEvent.keyDown(box(), { key: "z", metaKey: true });
    expect(box().value).toBe("Hello");
    fireEvent.keyDown(box(), { key: "z", metaKey: true, shiftKey: true });
    fireEvent.keyDown(box(), { key: "z", metaKey: true, shiftKey: true });
    expect(box().value).toBe("A rewritten text");
  });

  it("is one tab stop, and arrow keys skip buttons that cannot be used", () => {
    render(<Harness initial="Hello" />);
    const bar = screen.getByRole("toolbar", { name: "Writing tools" });
    const stops = () =>
      [...bar.querySelectorAll('button[tabindex="0"]')].map((b) => b.getAttribute("aria-label"));
    expect(stops()).toEqual(["Bulleted list"]);
    // Nothing to undo yet, so End lands on Emoji.
    fireEvent.keyDown(bar, { key: "End" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Emoji");
    expect(stops()).toEqual(["Emoji"]);
    fireEvent.keyDown(bar, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Bulleted list");
  });
});
