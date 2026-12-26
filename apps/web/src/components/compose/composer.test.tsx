// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composeText as t } from "../../lib/compose-text";
import { Composer } from "./composer";

const account = {
  id: "a1",
  network: "linkedin" as const,
  name: "Example",
  handle: null,
  status: "connected" as const,
};
const empty = { id: null, mainText: "", link: "", mediaIds: [], variants: {}, accountIds: [] };

function show(over: Partial<ComponentProps<typeof Composer>> = {}) {
  return render(
    <Composer
      csrfToken="t"
      memberId="m1"
      accounts={[]}
      media={[]}
      canUpload
      canSchedule
      canAccounts
      timeZone="Europe/Berlin"
      initial={empty}
      {...over}
    />,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/compose");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("no account yet leads to the next step", () => {
  it("gives a member who manages accounts the button, and does not send them to somebody else", () => {
    show();
    expect(screen.getByRole("heading", { name: t.noAccountsTitle })).toBeTruthy();
    expect(screen.getByRole("link", { name: t.connectAccount }).getAttribute("href")).toBe("/accounts");
    expect(screen.queryByText(/someone who manages/i)).toBeNull();
    expect(screen.queryByText(/ask/i)).toBeNull();
  });

  it("tells a member without that permission who can connect one, without a button", () => {
    show({ canAccounts: false });
    expect(screen.getByText(t.noAccountsOthers)).toBeTruthy();
    expect(screen.queryByRole("link", { name: t.connectAccount })).toBeNull();
  });

  it("says the same about an account that has to be reconnected", () => {
    const accounts = [{ ...account, status: "reconnect_needed" as const }];
    show({ accounts });
    expect(screen.getByText(t.reconnectSelf)).toBeTruthy();
    cleanup();
    show({ accounts, canAccounts: false });
    expect(screen.getByText(t.reconnect)).toBeTruthy();
  });
});

describe("text written before an account is connected", () => {
  const write = async () => {
    await userEvent.type(screen.getByLabelText(t.mainLabel), "New opening hours");
    await userEvent.type(screen.getByLabelText(t.linkLabel), "https://example.com/hours");
    // jsdom cannot open another page; the click is what the test is about.
    const link = screen.getByRole("link", { name: t.connectAccount });
    link.addEventListener("click", (e) => e.preventDefault());
    await userEvent.click(link);
  };
  const text = () => (screen.getByLabelText(t.mainLabel) as HTMLTextAreaElement).value;

  it("is back in the form when the member returns, once", async () => {
    show();
    await write();
    cleanup();
    show({ accounts: [account] });
    expect(text()).toBe("New opening hours");
    expect((screen.getByLabelText(t.linkLabel) as HTMLInputElement).value).toBe("https://example.com/hours");
    expect(sessionStorage.length).toBe(0);
    cleanup();
    show({ accounts: [account] });
    expect(text()).toBe("");
  });

  it("does not go to another member on the same browser, and is gone after them", async () => {
    show();
    await write();
    cleanup();
    show({ memberId: "m2" });
    expect(text()).toBe("");
    expect(sessionStorage.length).toBe(0);
  });

  it("does not land in another draft", async () => {
    show();
    await write();
    cleanup();
    show({ initial: { ...empty, id: "p2", mainText: "Another draft" } });
    expect(text()).toBe("Another draft");
    cleanup();
    show();
    expect(text()).toBe("New opening hours");
  });

  it("goes back to the draft it was written in", async () => {
    show({ initial: { ...empty, id: "p1", mainText: "Draft. " } });
    await write();
    cleanup();
    show();
    expect(text()).toBe("Draft. New opening hours");
    expect(window.location.search).toBe("?post=p1");
  });

  it("keeps nothing when nothing was written", async () => {
    show();
    const link = screen.getByRole("link", { name: t.connectAccount });
    link.addEventListener("click", (e) => e.preventDefault());
    await userEvent.click(link);
    expect(sessionStorage.length).toBe(0);
  });
});
