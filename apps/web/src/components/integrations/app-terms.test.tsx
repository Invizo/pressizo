// @vitest-environment jsdom
import type { AppTerm } from "@studio/core/apps/term-kinds";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { integrationsText as t } from "../../lib/integrations-text";
import { AppTerms } from "./app-terms";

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
const guides: AppTerm = { id: "t1", kind: "category", name: "Guides" };
const open = async (terms: AppTerm[], canEdit = true) => {
  render(<AppTerms app={{ slug: "shop", name: "Shop", terms }} canEdit={canEdit} csrfToken="csrf" />);
  await userEvent.click(
    screen.getByRole("button", { name: canEdit ? t.termsEditLabel("Shop") : t.termsViewLabel("Shop") }),
  );
  return within(screen.getByRole("dialog"));
};
const button = (name: string) => screen.getByRole("button", { name });

describe("the categories and tags of an app", () => {
  it("adds a name with Enter, shows it and is ready for the next", async () => {
    const calls = answer(201, { term: { id: "t2", kind: "tag", name: "Sales" } });
    const dialog = await open([]);
    expect(dialog.getByText(t.category.empty)).toBeTruthy();
    const field = dialog.getByLabelText<HTMLInputElement>(t.tag.field);
    await userEvent.type(field, "Sales{Enter}");
    await waitFor(() => expect(dialog.getByRole("listitem").textContent).toContain("Sales"));
    expect(calls).toHaveBeenCalledWith(
      "/api/apps/shop/terms",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ kind: "tag", name: "Sales" }) }),
    );
    expect(field.value).toBe("");
    expect(document.activeElement).toBe(field);
    expect(dialog.getByRole("status").textContent).toBe(t.termAdded("Sales"));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("says at the field what is wrong and keeps what was typed", async () => {
    answer(409, { error: "taken", message: 'There is already a category "Guides".' });
    const dialog = await open([guides]);
    const field = dialog.getByLabelText<HTMLInputElement>(t.category.field);
    await userEvent.type(field, "guides{Enter}");
    expect(await dialog.findByText('There is already a category "Guides".')).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.value).toBe("guides");
  });

  it("renames in place, and Cancel changes nothing", async () => {
    const calls = answer(200, { term: { ...guides, name: "How to" } });
    const dialog = await open([guides]);
    await userEvent.click(button(t.termRenameLabel("Guides")));
    await userEvent.click(button(t.cancel));
    expect(calls).not.toHaveBeenCalled();
    await userEvent.click(button(t.termRenameLabel("Guides")));
    const field = dialog.getByLabelText<HTMLInputElement>(t.termNewName("Guides"));
    expect(document.activeElement).toBe(field);
    await userEvent.clear(field);
    await userEvent.type(field, "How to{Enter}");
    await waitFor(() => expect(button(t.termRenameLabel("How to"))).toBeTruthy());
    expect(calls).toHaveBeenCalledWith(
      "/api/apps/shop/terms/t1",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("removes a name, and says when that failed", async () => {
    answer(500, { message: "Not now." });
    const dialog = await open([guides]);
    await userEvent.click(button(t.removeAppLabel("Guides")));
    expect((await dialog.findByRole("alert")).textContent).toContain("Not now.");
    answer(200, { term: guides });
    await userEvent.click(button(t.removeAppLabel("Guides")));
    await waitFor(() => expect(dialog.getByText(t.category.empty)).toBeTruthy());
    expect(document.activeElement).toBe(dialog.getByLabelText(t.category.field));
  });

  it("is only to read for a member who may not change it", async () => {
    const dialog = await open([guides], false);
    expect(dialog.getByText("Guides")).toBeTruthy();
    expect(dialog.queryByRole("textbox")).toBeNull();
    expect(dialog.queryByRole("button", { name: t.termRenameLabel("Guides") })).toBeNull();
  });
});
