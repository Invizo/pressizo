// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import { afterEach, expect, it, vi } from "vitest";
import { settingsText as t } from "../../lib/settings-text";
import { BioForm } from "./bio-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
afterEach(cleanup);

const answer = (status: number, body: unknown) => {
  const sent = vi.fn(
    async (_path: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }),
  );
  vi.stubGlobal("fetch", sent);
  return sent;
};
const show = () =>
  render(
    <ToastProvider>
      <BioForm csrfToken="t" bio="Runs the shop." longest={400} />
    </ToastProvider>,
  );
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: t.bioLabel });
const button = () => screen.getByRole<HTMLButtonElement>("button", { name: t.saveBio });

it("saves a changed text and shows it as it was kept", async () => {
  const sent = answer(200, { bio: "Writes about stock." });
  show();
  expect(button().disabled).toBe(true);
  await userEvent.clear(field());
  await userEvent.type(field(), "Writes  about stock.");
  await userEvent.click(button());
  await waitFor(() => expect(field().value).toBe("Writes about stock."));
  expect(sent.mock.calls[0]![0]).toBe("/api/account/bio");
  expect(button().disabled).toBe(true);
});

it("says at the field why a text is refused, and keeps what was typed", async () => {
  answer(400, { message: "Leave the email address out." });
  show();
  await userEvent.type(field(), " Write to me.");
  await userEvent.click(button());
  await waitFor(() => expect(field().getAttribute("aria-invalid")).toBe("true"));
  expect(screen.getByText("Leave the email address out.")).toBeTruthy();
  expect(field().value).toBe("Runs the shop. Write to me.");
});
