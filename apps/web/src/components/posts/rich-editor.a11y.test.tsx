// @vitest-environment jsdom
import axe from "axe-core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BodyEditor } from "./rich-editor";

// jsdom has no layout; ProseMirror asks for rectangles when it scrolls the selection into view.
const rects = { getClientRects: () => [], getBoundingClientRect: () => new DOMRect() };
Object.assign(Range.prototype, rects);
Object.assign(Text.prototype, rects);

afterEach(cleanup);

function Harness({ initial, readOnly = false }: { initial: string; readOnly?: boolean }) {
  const [body, setBody] = useState(initial);
  return (
    <main>
      <BodyEditor
        site={null}
        value={body}
        readOnly={readOnly}
        app="example-app"
        csrfToken="test"
        images={[]}
        onImagesChange={() => {}}
        onChange={setBody}
      />
    </main>
  );
}

const ready = () => waitFor(() => expect(document.querySelector(".ProseMirror")).not.toBeNull());
const tiptap = () => (document.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;

async function violations() {
  const result = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

describe("editor accessibility", () => {
  it("has no axe violations in visual mode", async () => {
    render(<Harness initial={"## A\n\nText"} />);
    await ready();
    expect(await violations()).toEqual([]);
  });

  it("has no axe violations in Markdown mode and when read only", async () => {
    render(<Harness initial={"~~x~~"} />);
    expect(await violations()).toEqual([]);
    cleanup();
    render(<Harness initial={"Text"} readOnly />);
    await ready();
    expect(await violations()).toEqual([]);
  });

  it("names the toolbar, every button, and the editing region", async () => {
    render(<Harness initial={"Text"} />);
    await ready();
    const toolbar = screen.getByRole("toolbar", { name: "Formatting" });
    const buttons = toolbar.querySelectorAll("button");
    expect(buttons.length).toBe(11);
    buttons.forEach((b) => expect(b.getAttribute("aria-label")).toBeTruthy());
    const region = screen.getByRole("textbox", { name: "Post text" });
    expect(region.getAttribute("aria-multiline")).toBe("true");
  });

  it("shows pressed state and moves between buttons with the arrow keys, one tab stop", async () => {
    render(<Harness initial={"A word"} />);
    await ready();
    act(() => {
      tiptap().commands.selectAll();
    });
    const bold = screen.getByRole("button", { name: "Bold" });
    expect(bold.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(bold);
    await waitFor(() => expect(bold.getAttribute("aria-pressed")).toBe("true"));
    const toolbar = screen.getByRole("toolbar");
    const stops = [...toolbar.querySelectorAll("button")].filter((b) => b.tabIndex === 0);
    expect(stops.length).toBe(1);
    const first = stops[0]!;
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).not.toBe(first);
    expect(document.activeElement?.closest("[role=toolbar]")).toBe(toolbar);
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Insert table");
  });

  it("bold shortcut works in the editing region", async () => {
    render(<Harness initial={"A word"} />);
    await ready();
    act(() => {
      tiptap().commands.selectAll();
    });
    fireEvent.keyDown(document.querySelector(".ProseMirror")!, { key: "b", ctrlKey: true });
    await waitFor(() => expect(tiptap().isActive("bold")).toBe(true));
  });

  it("Escape leaves the editing region so the next Tab goes on", async () => {
    render(<Harness initial={"Text"} />);
    await ready();
    const region = document.querySelector(".ProseMirror") as HTMLElement;
    region.focus();
    fireEvent.keyDown(region, { key: "Escape" });
    expect(document.activeElement).not.toBe(region);
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    expect(screen.getByText(/Escape, then Tab/)).toBeTruthy();
  });
});
