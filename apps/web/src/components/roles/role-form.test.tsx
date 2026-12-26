// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rolesText as t } from "../../lib/roles-text";
import { RolesManager } from "./roles-manager";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

let answer: { status: number; body: unknown };
let sent: number;
beforeEach(() => {
  sent = 0;
  vi.stubGlobal("fetch", async () => {
    sent += 1;
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function openForm() {
  render(
    <ToastProvider>
      <RolesManager
        roles={[]}
        groups={[]}
        locked={[]}
        apps={[{ slug: "shop", name: "Shop" }]}
        csrfToken="t"
      />
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: t.newRole }));
  const dialog = within(await screen.findByRole("dialog"));
  const name = dialog.getByLabelText<HTMLInputElement>(t.nameLabel);
  await userEvent.type(name, "Editor");
  return { dialog, name, submit: () => userEvent.click(dialog.getByRole("button", { name: t.create })) };
}

describe("an error in the role form is where the person looks", () => {
  it.each(["name_taken", "name_invalid"])("%s: at the name, which gets the focus", async (error) => {
    const { name, submit } = await openForm();
    answer = { status: 409, body: { error, message: "A role with that name already exists" } };
    await submit();
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    const message = document.getElementById(name.getAttribute("aria-describedby")!.split(" ").at(-1)!);
    expect(message?.textContent).toBe("A role with that name already exists");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(document.activeElement).toBe(name);
    // Another name is another try: the old answer does not stay beside it.
    await userEvent.type(name, "s");
    expect(name.getAttribute("aria-invalid")).toBeNull();
  });

  it("no app chosen: at the choice of apps, and nothing is sent", async () => {
    const { dialog, submit } = await openForm();
    await userEvent.click(dialog.getByRole("radio", { name: t.onlyThese }));
    await submit();
    const group = within(dialog.getByRole("group", { name: t.appsLegend }));
    expect(group.getByRole("alert").textContent).toBe(t.pickAnApp);
    expect(document.activeElement).toBe(dialog.getByRole("radio", { name: t.onlyThese }));
    expect(sent).toBe(0);
  });

  it("anything else: beside the buttons, which never scroll away", async () => {
    const { dialog, submit } = await openForm();
    answer = { status: 403, body: { error: "role_above_own", message: "You cannot give that away." } };
    await submit();
    const alert = await dialog.findByRole("alert");
    expect(alert.textContent).toBe("You cannot give that away.");
    expect(alert.closest("form")).toBeNull();
    expect(alert.parentElement).toBe(dialog.getByRole("button", { name: t.create }).parentElement);
  });
});
