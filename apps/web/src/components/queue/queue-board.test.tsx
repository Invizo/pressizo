// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queueText as t } from "../../lib/queue-text";
import { QueueBoard, type BoardGroup } from "./queue-board";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (canAccounts: boolean, groups: BoardGroup[] = []) =>
  render(
    <QueueBoard
      csrfToken="t"
      timeZone="Europe/Berlin"
      canSchedule
      canApprove={false}
      canAccounts={canAccounts}
      canDraft
      publicAddress
      groups={groups}
      waiting={[]}
      drafts={null}
    />,
  );

const group = (over: Partial<BoardGroup>): BoardGroup => ({
  id: "a1",
  network: "facebook",
  networkName: "Facebook",
  name: "Example Shop",
  handle: null,
  status: "connected",
  paused: false,
  manageable: true,
  slots: ["09:00"],
  ownSlots: false,
  items: [],
  ...over,
});

describe("two accounts on one network", () => {
  it("names the account on each pause and resume button, so they can be told apart", () => {
    show(true, [group({}), group({ id: "a2", name: "Example Blog", paused: true })]);
    expect(screen.getByRole("button", { name: "Pause queue: Example Shop on Facebook" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume queue: Example Blog on Facebook" })).toBeTruthy();
  });

  it("says in the notice which account was paused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({})),
    );
    show(true, [group({}), group({ id: "a2", name: "Example Blog" })]);
    await userEvent.click(screen.getByRole("button", { name: "Pause queue: Example Blog on Facebook" }));
    expect(await screen.findByText("Example Blog on Facebook is paused.")).toBeTruthy();
  });
});

describe("an account of the whole company", () => {
  it("shows its queue without the buttons to a member who works on some apps", () => {
    show(true, [group({ manageable: false })]);
    expect(screen.getByRole("heading", { name: /Example Shop/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pause queue/ })).toBeNull();
    expect(screen.queryByRole("button", { name: new RegExp(t.changeTimes) })).toBeNull();
  });
});

describe("a queue without accounts", () => {
  it("leads a member who manages accounts to Accounts", () => {
    show(true);
    expect(screen.getByRole("link", { name: t.connectAccount }).getAttribute("href")).toBe("/accounts");
    expect(screen.queryByText(t.noAccountsOthers)).toBeNull();
  });

  it("tells the others who can connect one", () => {
    show(false);
    expect(screen.getByText(t.noAccountsOthers)).toBeTruthy();
    expect(screen.queryByRole("link", { name: t.connectAccount })).toBeNull();
  });
});
