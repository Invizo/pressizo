// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_MS, SEEN_MS, ToastProvider, useToast, type ToastInput } from "./toast";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Page({ toasts }: { toasts: ToastInput[] }) {
  const { show } = useToast();
  return toasts.map((toast) => (
    <button key={toast.title} onClick={() => show(toast)}>
      {`show ${toast.title}`}
    </button>
  ));
}
const page = (...toasts: ToastInput[]) =>
  render(
    <ToastProvider>
      <Page toasts={toasts} />
    </ToastProvider>,
  );
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("a toast", () => {
  it("offers its one action, does it once and closes", () => {
    const onSelect = vi.fn();
    page({ title: "Saved", action: { label: "Undo", altText: "Change it back in the list", onSelect } });
    press("show Saved");
    press("Undo");
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("has only Dismiss when there is nothing to do", () => {
    page({ title: "Saved" });
    press("show Saved");
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("takes the place of the one before it in the same group, and leaves the others", () => {
    page({ title: "First", group: "links" }, { title: "Second", group: "links" }, { title: "Other" });
    press("show First");
    press("show Other");
    press("show Second");
    const shown = screen.getAllByRole("button", { name: "Dismiss" });
    expect(shown).toHaveLength(2);
    expect(shown.map((b) => b.closest("li")?.textContent)).toEqual([
      expect.stringContaining("Other"),
      expect.stringContaining("Second"),
    ]);
  });
});

describe("a toast goes away by itself", () => {
  const shown = (title: string) =>
    screen.queryByRole("button", { name: "Dismiss" })?.closest("li")?.textContent?.includes(title) ?? false;
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it("after half a second when it only says that something worked, also under the pointer", () => {
    vi.useFakeTimers();
    page({ title: "Saved", tone: "success" });
    press("show Saved");
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Dismiss" }).closest("li")!);
    wait(SEEN_MS - 1);
    expect(shown("Saved")).toBe(true);
    wait(1);
    expect(shown("Saved")).toBe(false);
    expect(SEEN_MS).toBe(500);
  });

  it.each<ToastInput>([
    { title: "Not saved", tone: "error" },
    { title: "Gil gets no notice" },
    { title: "Your doc is back", description: "It is at the top now.", tone: "success" },
    {
      title: "Deleted",
      tone: "success",
      action: { label: "Undo", altText: "Restore it from the trash", onSelect: () => {} },
    },
  ])("later when there is something to read or to press: $title", (toast) => {
    vi.useFakeTimers();
    page(toast);
    press(`show ${toast.title}`);
    wait(READ_MS - 1);
    expect(shown(toast.title)).toBe(true);
    wait(1);
    expect(shown(toast.title)).toBe(false);
  });

  it("not while the pointer is on an error, but once it left", () => {
    vi.useFakeTimers();
    page({ title: "Not saved", tone: "error" });
    press("show Not saved");
    const item = screen.getByRole("button", { name: "Dismiss" }).closest("li")!;
    fireEvent.pointerEnter(item);
    wait(READ_MS * 3);
    expect(shown("Not saved")).toBe(true);
    fireEvent.pointerLeave(item);
    wait(READ_MS);
    expect(shown("Not saved")).toBe(false);
  });

  it("also after the one before it was dismissed with the pointer on it", () => {
    vi.useFakeTimers();
    page({ title: "First" }, { title: "Second" });
    press("show First");
    fireEvent.pointerMove(screen.getByRole("button", { name: "Dismiss" }));
    press("Dismiss");
    expect(shown("First")).toBe(false);
    press("show Second");
    expect(shown("Second")).toBe(true);
    wait(READ_MS);
    expect(shown("Second")).toBe(false);
  });
});
