// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import { afterEach, expect, it, vi } from "vitest";
import { TrashTable } from "./trash-table";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockReset();
});

const show = (answer: Response) => {
  const fetched = vi.fn(async (..._: unknown[]) => answer);
  vi.stubGlobal("fetch", fetched);
  render(
    <ToastProvider>
      <TrashTable
        csrfToken="token"
        rows={[{ id: "p1", title: "Sync stock", websites: "Gridora", deleted: "4 Jan 2027, 10:00" }]}
      />
    </ToastProvider>,
  );
  return fetched;
};

it("restores a post, says what the Studio answered and reads the list again", async () => {
  const fetched = show(Response.json({ message: "Restored. It is a draft." }));
  expect(screen.getByRole("button", { name: "Restore" }).getAttribute("aria-describedby")).toBe("trash-p1");
  await userEvent.click(screen.getByRole("button", { name: "Restore" }));
  expect(fetched.mock.calls[0]).toMatchObject([
    "/api/posts/p1/undelete",
    { method: "POST", headers: { "x-csrf-token": "token" } },
  ]);
  expect((await screen.findAllByText("Restored. It is a draft.")).length).toBeGreaterThan(0);
  expect(refresh).toHaveBeenCalledOnce();
});

it("keeps the row and gives the reason when a post cannot be restored", async () => {
  show(Response.json({ message: "The app was removed." }, { status: 409 }));
  await userEvent.click(screen.getByRole("button", { name: "Restore" }));
  expect((await screen.findByRole("alert")).textContent).toBe("The app was removed.");
  expect(refresh).not.toHaveBeenCalled();
  expect(screen.getByText("Sync stock")).toBeTruthy();
});
