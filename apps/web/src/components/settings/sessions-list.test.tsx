// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { ToastProvider } from "@studio/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { settingsText as t } from "../../lib/settings-text";
import { SessionsList } from "./sessions-list";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
afterEach(cleanup);

const row = (id: string, current: boolean) => ({
  id,
  device: `Browser ${id}`,
  ip: null,
  signedIn: "1 Jan 2027",
  lastUsed: "2 Jan 2027",
  current,
});
const show = (readOnly: boolean) =>
  render(
    <ToastProvider>
      <SessionsList sessions={[row("a", true), row("b", false)]} csrfToken="t" readOnly={readOnly} />
    </ToastProvider>,
  );

describe("sessions on the Settings page", () => {
  it("offers to sign out each one and all others", () => {
    show(false);
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.getByRole("button", { name: t.signOutOthers })).toBeTruthy();
  });

  it("in a role preview, where nothing can be changed, lists them without buttons", () => {
    show(true);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});
