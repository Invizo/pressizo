// @vitest-environment jsdom
import { usualOrder } from "@studio/networks/publishing/tabs";
import { ToastProvider } from "@studio/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextOrder, socialHref, tabHref, type ShownSocial } from "./social-list-link";
import { SocialTable, type SocialRow } from "./social-table";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const all: ShownSocial = { q: "", app: "", status: "", network: "", author: "", ...usualOrder(null) };

const x = {
  accountId: "a1",
  network: "x",
  name: "Example Shop",
  status: "published",
  url: null,
  error: null,
} as const;
const row = (over: Partial<SocialRow>): SocialRow => ({
  id: "p1",
  text: "We open at nine",
  status: "draft",
  deliveries: [],
  can: [],
  author: "Owner",
  at: null,
  atInput: "",
  updated: "1 Jan 2027, 10:00",
  picture: null,
  reactions: null,
  clicks: null,
  moving: false,
  ...over,
});
const show = (rows: SocialRow[], canApprove = false) =>
  render(
    <ToastProvider>
      <SocialTable rows={rows} shown={all} csrfToken="t" timeZone="Europe/Berlin" canApprove={canApprove} />
    </ToastProvider>,
  );
const menu = async () => {
  await userEvent.click(screen.getByRole("button", { name: /^Actions for/ }));
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
};

describe("the address of the list", () => {
  it("is short for the first page in its usual order and keeps what was chosen", () => {
    expect(socialHref(all)).toBe("/social-posts");
    expect(socialHref({ ...all, q: "shop hours", network: "x" }, 30)).toBe(
      "/social-posts?q=shop+hours&network=x&offset=30",
    );
  });

  it("gives each tab its own order: what is next, or what was last", () => {
    expect(tabHref({ ...all, app: "gridora" }, "scheduled")).toBe(
      "/social-posts?app=gridora&status=scheduled",
    );
    expect(usualOrder("scheduled")).toEqual({ sort: "date", dir: "asc" });
    expect(usualOrder("published")).toEqual({ sort: "date", dir: "desc" });
  });

  it("turns a column round on the second press", () => {
    const first = nextOrder(all, "date");
    expect(first).toEqual({ sort: "date", dir: "desc" });
    expect(nextOrder({ ...all, ...first }, "date")).toEqual({ sort: "date", dir: "asc" });
  });
});

describe("where a post was posted", () => {
  it("links to the post on each network and gives the reason where it failed", () => {
    show([
      row({
        status: "partly_failed",
        deliveries: [
          { ...x, url: "https://x.example.com/1" },
          {
            ...x,
            accountId: "a2",
            network: "linkedin",
            name: "Example Page",
            status: "failed",
            error: "Sign in again.",
          },
        ],
      }),
    ]);
    const links = screen.getAllByRole("link", { name: "View post of Example Shop on X" });
    expect(links[0]!.getAttribute("href")).toBe("https://x.example.com/1");
    expect(links[0]!.getAttribute("rel")).toContain("noopener");
    expect(screen.queryByRole("link", { name: /Example Page/ })).toBeNull();
    expect(screen.getByText("Example Page on LinkedIn: Sign in again.")).toBeTruthy();
  });

  it("says when no account was chosen and when a post has no words", () => {
    show([row({ text: "" })]);
    expect(screen.getAllByText("No account chosen").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "(no text)" }).getAttribute("href")).toBe("/compose?post=p1");
  });
});

describe("what can be done with a post", () => {
  it("offers only what its status and the member allow", async () => {
    show([row({ can: ["delete"] })]);
    expect(await menu()).toEqual(["Open draft", "Duplicate", "Delete draft"]);
    cleanup();
    show([row({ status: "queued", can: ["reschedule", "publish", "edit"] })]);
    expect(await menu()).toEqual([
      "Open status",
      "Back to drafts and edit",
      "Change time",
      "Publish now",
      "Duplicate",
    ]);
    cleanup();
    show([row({ status: "published" })]);
    expect(await menu()).toEqual(["Open status", "Duplicate"]);
  });

  it("leads only an approver from a waiting post to Queue", async () => {
    show([row({ status: "waiting_approval" })]);
    expect(await menu()).not.toContain("Approve in Queue");
    cleanup();
    show([row({ status: "waiting_approval" })], true);
    expect(await menu()).toContain("Approve in Queue");
  });

  it("deletes a draft after a question, and says why when the Studio refuses", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ message: "Only drafts can be deleted." }, { status: 409 }),
    );
    vi.stubGlobal("fetch", fetch);
    show([row({ can: ["delete"] })]);
    await menu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete draft" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this draft?" });
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Only drafts can be deleted.");
    expect(fetch).toHaveBeenCalledWith("/api/social/posts/p1", expect.objectContaining({ method: "DELETE" }));
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("sends a failed post again to the accounts that did not take it", async () => {
    const fetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetch);
    show([
      row({ status: "failed", can: ["retry"], deliveries: [{ ...x, status: "failed", error: "Busy." }] }),
    ]);
    await menu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Send again where it failed" }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(fetch).toHaveBeenCalledWith(
      "/api/social/posts/p1/retry",
      expect.objectContaining({ method: "POST" }),
    );
    expect((await screen.findAllByText("Sending again to 1 account")).length).toBeGreaterThan(0);
  });
});
