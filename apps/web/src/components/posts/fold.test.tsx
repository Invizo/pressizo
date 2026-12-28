// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Fold } from "./fold";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const isOpen = (id: string) => screen.getByTestId<HTMLDetailsElement>(id).open;
const heading = (name: string) => screen.getByRole("heading", { name }).closest("summary")!;
const cover = (attention = false) => (
  <Fold title="Cover image" testId="cover" startsOpen attention={attention}>
    <p>A picture</p>
  </Fold>
);

describe("a section of the settings column", () => {
  it("stays folded in this browser until the member opens it again", () => {
    render(cover());
    expect(isOpen("cover")).toBe(true);
    fireEvent.click(heading("Cover image"));
    expect(isOpen("cover")).toBe(false);
    cleanup();

    render(cover());
    expect(isOpen("cover")).toBe(false);
    fireEvent.click(heading("Cover image"));
    cleanup();

    render(cover());
    expect(isOpen("cover")).toBe(true);
  });

  it("opens when it holds something to see now, and is folded again the next time", () => {
    localStorage.setItem("studio-editor-folded", '["cover"]');
    const { rerender } = render(cover());
    expect(isOpen("cover")).toBe(false);
    rerender(cover(true));
    expect(isOpen("cover")).toBe(true);
    cleanup();
    render(cover());
    expect(isOpen("cover")).toBe(false);
  });

  it("starts open when what the browser kept cannot be read", () => {
    localStorage.setItem("studio-editor-folded", "{broken");
    render(cover());
    expect(isOpen("cover")).toBe(true);
  });

  it("starts closed for the rest and says when it was opened", async () => {
    const onOpen = vi.fn();
    render(
      <Fold title="History" testId="history" onOpen={onOpen}>
        <p>Versions</p>
      </Fold>,
    );
    expect(isOpen("history")).toBe(false);
    fireEvent.click(heading("History"));
    expect(isOpen("history")).toBe(true);
    await vi.waitFor(() => expect(onOpen).toHaveBeenCalled());
    expect(localStorage.getItem("studio-editor-folded")).toBeNull();
  });
});
