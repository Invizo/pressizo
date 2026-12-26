// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorText as t } from "../../lib/editor-text";
import { HistoryPanel } from "./history-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const revision = (sha: string, current: boolean) => ({
  sha,
  message: `Commit ${sha}`,
  authorName: "Ana",
  date: "2027-01-05T08:00:00.000Z",
  current,
});
let posted: { path: string; body: unknown }[];
let restoreAnswer: { status: number; body: unknown };
beforeEach(() => {
  posted = [];
  restoreAnswer = { status: 200, body: { message: "Restored the version." } };
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posted.push({ path, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(restoreAnswer.body), { status: restoreAnswer.status });
    }
    return new Response(JSON.stringify({ revisions: [revision("new", true), revision("old", false)] }));
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function ask() {
  const beforeRestore = vi.fn(async () => true);
  render(<HistoryPanel postId="p" csrfToken="t" timeZone="UTC" canWrite beforeRestore={beforeRestore} />);
  const fold = screen.getByTestId("history") as HTMLDetailsElement;
  fold.open = true;
  fold.dispatchEvent(new Event("toggle"));
  await userEvent.click(await screen.findByRole("button", { name: t.histRestore }));
  return { dialog: within(await screen.findByRole("dialog")), beforeRestore };
}

describe("restoring an older version", () => {
  it("asks first, names the version and says what is replaced; Cancel changes nothing", async () => {
    const { dialog, beforeRestore } = await ask();
    expect(dialog.getByText(t.histRestoreBody("5 Jan 2027, 08:00"))).toBeTruthy();
    expect(posted).toEqual([]);
    await userEvent.click(dialog.getByRole("button", { name: t.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(posted).toEqual([]);
    expect(beforeRestore).not.toHaveBeenCalled();
  });

  it("restores after the answer", async () => {
    const { dialog } = await ask();
    // A failure leaves the page as it is, so this test needs no reload.
    restoreAnswer = { status: 409, body: { message: "The post changed on GitHub." } };
    await userEvent.click(dialog.getByRole("button", { name: t.histRestore }));
    await waitFor(() => expect(posted).toEqual([{ path: "/api/posts/p/restore", body: { sha: "old" } }]));
    expect((await screen.findByTestId("history-result")).textContent).toBe("The post changed on GitHub.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
