// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast, type ToastInput } from "./toast";

afterEach(cleanup);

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
