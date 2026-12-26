// @vitest-environment jsdom
import { ToastProvider } from "@studio/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShownPosts } from "./post-list-link";
import { nextOrder, postsHref } from "./post-list-link";
import { PostTable, type PostTableRow } from "./post-table";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const shown: ShownPosts = { q: "", app: "", status: "", author: "", sort: "updated", dir: "desc" };
const row = (id: string, title: string, status: PostTableRow["status"]): PostTableRow => ({
  id,
  title,
  status,
  appName: "Gridora",
  authorName: "Ana",
  date: "5 Jan 2027",
  updated: "24 Dec 2026, 14:29",
});
const rows = [row("a", "Alpha", "scheduled"), row("b", "Bravo", "visible"), row("c", "Charlie", "scheduled")];
const show = (canPublish = true, list = shown) =>
  render(
    <ToastProvider>
      <PostTable
        rows={rows}
        shown={list}
        siteName="blog.example.com"
        canPublish={canPublish}
        csrfToken="token"
      />
    </ToastProvider>,
  );
const reply = (status: number, message: string) => new Response(JSON.stringify({ message }), { status });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the order of the list", () => {
  it("marks the sorted column and links each column to its next order", () => {
    show();
    expect(screen.getByRole("columnheader", { name: "Changed" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
    expect(screen.getByRole("columnheader", { name: "Post" }).getAttribute("aria-sort")).toBeNull();
    expect(screen.getByRole("link", { name: "Post" }).getAttribute("href")).toBe("/posts?sort=title&dir=asc");
    expect(screen.getByRole("link", { name: "Changed" }).getAttribute("href")).toBe(
      "/posts?sort=updated&dir=asc",
    );
  });

  it("keeps the filters in the address, and nothing for the usual order", () => {
    const filtered = { ...shown, app: "gridora", status: "hidden" as const };
    expect(postsHref({ ...filtered, ...nextOrder(filtered, "date") }, 30)).toBe(
      "/posts?app=gridora&status=hidden&sort=date&dir=desc&offset=30",
    );
    expect(postsHref(shown)).toBe("/posts");
  });
});

describe("the Drafts page", () => {
  const drafts: ShownPosts = { ...shown, status: "hidden", drafts: true };

  it("keeps its own address with every filter and order, and leaves the status out of it", () => {
    expect(postsHref(drafts)).toBe("/posts/drafts");
    expect(postsHref({ ...drafts, app: "gridora", ...nextOrder(drafts, "title") }, 30)).toBe(
      "/posts/drafts?app=gridora&sort=title&dir=asc&offset=30",
    );
  });

  it("has no Status column, because every post in it has the same one", () => {
    show(true, drafts);
    expect(screen.getByRole("region", { name: "Drafts" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Status" })).toBeNull();
    expect(screen.getByRole("link", { name: "Post" }).getAttribute("href")).toBe(
      "/posts/drafts?sort=title&dir=asc",
    );
    cleanup();
    show();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
  });
});

describe("selected posts", () => {
  it("offers no selection to a member who may not publish", () => {
    show(false);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("offers only what applies, and sends it for those posts only", async () => {
    const user = userEvent.setup();
    const fetched = vi.fn(async () => reply(200, "Done."));
    vi.stubGlobal("fetch", fetched);
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select Alpha" }));
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select all posts on this page" }));
    expect(screen.getByText("3 selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hide" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Cancel schedule" }));
    const dialog = screen.getByRole("dialog");
    expect(fetched).not.toHaveBeenCalled();
    expect(within(dialog).getByText("Alpha")).toBeTruthy();
    expect(within(dialog).queryByText("Bravo")).toBeNull();
    expect(dialog.textContent).toContain("1 selected post is left as it is");

    await user.click(within(dialog).getByRole("button", { name: "Cancel schedule" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetched.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      "/api/posts/a/visibility",
      "/api/posts/c/visibility",
    ]);
    const init = (fetched.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(init.body).toBe('{"action":"cancel_schedule"}');
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("token");
    expect(router.refresh).toHaveBeenCalled();
    expect(screen.queryByText("3 selected")).toBeNull();
  });

  it("says which posts failed and why, and keeps those selected", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/c/") ? reply(422, "The description is missing.") : reply(200, "Done."),
      ),
    );
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select Alpha" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Charlie" }));
    await user.click(screen.getByRole("button", { name: "Make visible" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Make visible" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Charlie");
    expect(alert.textContent).toContain("The description is missing.");
    expect(alert.textContent).not.toContain("Alpha");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
  });
});

it("opens a post from anywhere on its row, but not from its checkbox", async () => {
  const user = userEvent.setup();
  show();
  await user.click(screen.getByRole("checkbox", { name: "Select Bravo" }));
  expect(router.push).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole("row", { name: /Bravo/ })).getAllByText("Ana")[0]!);
  expect(router.push).toHaveBeenCalledWith("/posts/b");
});
