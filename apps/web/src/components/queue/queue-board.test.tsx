// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queueText as t } from "../../lib/queue-text";
import { QueueBoard } from "./queue-board";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
afterEach(cleanup);

const show = (canAccounts: boolean) =>
  render(
    <QueueBoard
      csrfToken="t"
      timeZone="Europe/Berlin"
      canSchedule
      canApprove={false}
      canAccounts={canAccounts}
      groups={[]}
      waiting={[]}
      drafts={null}
    />,
  );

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
