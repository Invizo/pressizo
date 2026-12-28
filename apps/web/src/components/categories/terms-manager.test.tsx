// @vitest-environment jsdom
import type { TermKind } from "@studio/core/apps/term-kinds";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { termsText as t } from "../../lib/terms-text";
import { TermsManager, type CountedTerm } from "./terms-manager";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const answer = (status: number, body: unknown) => {
  const calls = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", calls);
  return calls;
};
const guides: CountedTerm = { id: "t1", kind: "category", name: "Guides", posts: 3 };
const open = (initial: CountedTerm[], kind: TermKind = "category") =>
  render(<TermsManager app="shop" kind={kind} initial={initial} csrfToken="csrf" />);
const button = (name: string) => screen.getByRole("button", { name });

describe("the categories and tags of a website", () => {
  it("adds a name with Enter, shows it and is ready for the next", async () => {
    const calls = answer(201, { term: { id: "t2", kind: "tag", name: "Sales" } });
    open([], "tag");
    expect(screen.getByText(t.tag.empty)).toBeTruthy();
    const field = screen.getByLabelText<HTMLInputElement>(t.tag.field);
    await userEvent.type(field, "Sales{Enter}");
    expect(await screen.findByRole("row", { name: /^Sales 0/ })).toBeTruthy();
    expect(calls).toHaveBeenCalledWith(
      "/api/apps/shop/terms",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ kind: "tag", name: "Sales" }) }),
    );
    expect(field.value).toBe("");
    expect(document.activeElement).toBe(field);
    expect(screen.getByRole("status").textContent).toBe(t.added("Sales"));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("says at the field what is wrong and keeps what was typed", async () => {
    answer(409, { error: "taken", message: 'There is already a category "Guides".' });
    open([guides]);
    const field = screen.getByLabelText<HTMLInputElement>(t.category.field);
    await userEvent.type(field, "guides{Enter}");
    expect(await screen.findByText('There is already a category "Guides".')).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.value).toBe("guides");
  });

  it("renames in place, and Cancel changes nothing", async () => {
    const calls = answer(200, { term: { id: "t1", kind: "category", name: "How to" } });
    open([guides]);
    await userEvent.click(button(t.renameLabel("Guides")));
    await userEvent.click(button(t.cancel));
    expect(calls).not.toHaveBeenCalled();
    await userEvent.click(button(t.renameLabel("Guides")));
    const field = screen.getByLabelText<HTMLInputElement>(t.newName("Guides"));
    expect(document.activeElement).toBe(field);
    await userEvent.clear(field);
    await userEvent.type(field, "How to{Enter}");
    await waitFor(() => expect(button(t.renameLabel("How to"))).toBeTruthy());
    expect(calls).toHaveBeenCalledWith(
      "/api/apps/shop/terms/t1",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("removes a name, and says when that failed", async () => {
    answer(500, { message: "Not now." });
    open([guides]);
    await userEvent.click(button(t.removeLabel("Guides")));
    expect((await screen.findByRole("alert")).textContent).toContain("Not now.");
    answer(200, { term: guides });
    await userEvent.click(button(t.removeLabel("Guides")));
    await waitFor(() => expect(screen.getByText(t.category.empty)).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByLabelText(t.category.field));
  });

  it("takes the numbers and what others changed from the server after a refresh", () => {
    const view = open([guides]);
    view.rerender(
      <TermsManager app="shop" kind="category" initial={[{ ...guides, posts: 4 }]} csrfToken="csrf" />,
    );
    expect(screen.getByRole("row", { name: /^Guides 4/ })).toBeTruthy();
  });
});
