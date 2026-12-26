// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { integrationsText as t } from "../../lib/integrations-text";
import type { AccountView } from "./accounts";
import { ChooseRepository } from "./choose-repository";
import type { RepositoryView } from "./repository-list";

const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeAll(() => {
  // jsdom has no layout: the list and the menu ask for these.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const repo = (fullName: string, over: Partial<RepositoryView> = {}): RepositoryView => ({
  fullName,
  name: fullName.split("/")[1]!,
  defaultBranch: "main",
  private: true,
  pushedAt: "2026-12-03T09:00:00.000Z",
  ...over,
});
const account = (id: string, login: string): AccountView => ({
  id,
  login,
  personal: false,
  approved: true,
  suspended: false,
  inUse: false,
});
const ORG = account("1001", "example-org");
const USER = account("2002", "example-user");

type Reply = { status: number; body: unknown };
/** What the Studio's own routes answer: repositories per account, one list of branches, and the connect request. */
let github: Record<string, RepositoryView[] | Reply>;
let calls: { path: string; body: unknown }[];
beforeEach(() => {
  calls = [];
  github = {
    "1001": [repo("example-org/store"), repo("example-org/docs", { private: false, pushedAt: null })],
    "2002": [repo("example-user/notes")],
  };
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, "http://localhost:3000");
    calls.push({ path: url.pathname, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url.pathname === "/api/github/repositories") {
      const answer = github[url.searchParams.get("installation")!]!;
      return Array.isArray(answer)
        ? new Response(JSON.stringify({ repositories: answer }))
        : new Response(JSON.stringify(answer.body), { status: answer.status });
    }
    if (url.pathname === "/api/github/branches")
      return new Response(JSON.stringify({ branches: ["main", "drafts"] }));
    return new Response("{}");
  });
});

const onPick = vi.fn();
const show = (accounts = [ORG, USER], canInstall = true) =>
  render(
    <ToastProvider>
      <ChooseRepository
        accounts={accounts}
        canInstall={canInstall}
        timeZone="Europe/Berlin"
        csrfToken="t"
        onPick={onPick}
      />
    </ToastProvider>,
  );
const rows = () => screen.queryAllByRole("option").filter((o) => o.closest("[cmdk-list]"));
const names = () => rows().map((r) => r.textContent!.replace(/(Private|Public).*/, ""));
const search = () => screen.getByRole("combobox", { name: t.repositoryLabel });
const connect = () => screen.getByRole("button", { name: t.connect }) as HTMLButtonElement;

describe("choosing the repository", () => {
  it("says what it is reading, then shows the account's repositories with what is known about them", async () => {
    show();
    expect(screen.getByRole("status").textContent).toBe(t.repositoriesLoading("example-org"));
    await screen.findByText("store");
    expect(names()).toEqual(["store", "docs"]);
    expect(rows()[0]!.textContent).toContain("Private");
    expect(rows()[0]!.textContent).toContain("Changed 3 Dec 2026");
    expect(rows()[1]!.textContent).toContain("Public");
    expect(rows()[1]!.textContent).toContain(t.repositoryUnchanged);
  });

  it("chooses none of several, and connects only after a choice", async () => {
    show();
    await screen.findByText("store");
    expect(connect().disabled).toBe(true);
    fireEvent.click(screen.getByText("docs"));
    expect(onPick).toHaveBeenLastCalledWith({ repository: "example-org/docs", branch: "main" });
    expect(rows()[1]!.getAttribute("aria-checked")).toBe("true");
    await screen.findByRole("option", { name: "drafts" });
    fireEvent.change(screen.getByLabelText(t.branchLabel), { target: { value: "drafts" } });
    expect(onPick).toHaveBeenLastCalledWith({ repository: "example-org/docs", branch: "drafts" });
    fireEvent.click(connect());
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(calls.at(-1)).toEqual({
      path: "/api/github/connect",
      body: { installationId: "1001", repository: "example-org/docs", branch: "drafts" },
    });
  });

  it("says that no posts were read while the site is not set up", async () => {
    show([USER]);
    await waitFor(() => expect(connect().disabled).toBe(false));
    fireEvent.click(connect());
    expect(await screen.findByText(t.connectedNotRead("example-user/notes"))).toBeTruthy();
  });

  it("has already chosen the only repository the App can reach", async () => {
    show([USER]);
    await waitFor(() => expect(connect().disabled).toBe(false));
    expect(onPick).toHaveBeenLastCalledWith({ repository: "example-user/notes", branch: "main" });
  });

  it("finds one by part of its name, and says so when none matches", async () => {
    show();
    await screen.findByText("store");
    fireEvent.change(search(), { target: { value: " TOR" } });
    expect(names()).toEqual(["store"]);
    fireEvent.change(search(), { target: { value: "nothing-like-it" } });
    expect(rows()).toEqual([]);
    expect(screen.getByText(t.noMatch("example-org", "nothing-like-it"))).toBeTruthy();
  });

  it("names the chosen repository beside the button, also when the search hides its row", async () => {
    show();
    await userEvent.click(await screen.findByRole("option", { name: /docs/ }));
    await userEvent.type(screen.getByRole("combobox", { name: t.repositoryLabel }), "store");
    expect(names()).toEqual(["store"]);
    expect(screen.getByTestId("chosen-repository").textContent).toBe("example-org/docs");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: t.connect }).disabled).toBe(false);
  });

  it("finds every one of 250 repositories, though it draws only the last changed", async () => {
    github["1001"] = Array.from({ length: 250 }, (_, i) =>
      repo(`example-org/project-${String(i).padStart(3, "0")}`),
    );
    show();
    await screen.findByText("project-000");
    expect(rows()).toHaveLength(100);
    expect(screen.getByText(/The 100 last changed of 250 repositories/)).toBeTruthy();
    fireEvent.change(search(), { target: { value: "project-249" } });
    expect(names()).toEqual(["project-249"]);
  });

  it("works with the keyboard alone: type, arrow, Enter", async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText("store");
    await user.click(search());
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onPick).toHaveBeenLastCalledWith({ repository: "example-org/docs", branch: "main" });
    expect(calls.some((c) => c.path === "/api/github/connect")).toBe(false);
  });
});

describe("the account switcher", () => {
  const open = async () => {
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: `${t.accountLabel} example-org` });
    trigger.focus();
    await user.keyboard("{Enter}");
    return user;
  };

  it("shows the other account's repositories, clears the search and drops the choice", async () => {
    show();
    await screen.findByText("store");
    fireEvent.click(screen.getByText("store"));
    fireEvent.change(search(), { target: { value: "sto" } });
    const user = await open();
    await user.click(screen.getByRole("menuitemradio", { name: "example-user" }));
    await screen.findByText("notes");
    expect(names()).toEqual(["notes"]);
    expect((search() as HTMLInputElement).value).toBe("");
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(connect().disabled).toBe(true);
  });

  it("holds Manage accounts, which opens GitHub's page", async () => {
    show();
    await screen.findByText("store");
    await open();
    const menu = screen.getByRole("menu");
    const link = within(menu).getByRole("menuitem", { name: t.manageAccounts });
    expect(link.getAttribute("href")).toBe("/api/github/install");
  });

  it("leaves Manage accounts out when a return from GitHub could not be checked", async () => {
    show([ORG, USER], false);
    await screen.findByText("store");
    await open();
    expect(screen.queryByRole("menuitem", { name: t.manageAccounts })).toBeNull();
    // The sentence that names the menu entry goes with it.
    expect(screen.queryByText(t.notInList, { exact: false })).toBeNull();
  });
});

describe("when GitHub gives nothing", () => {
  it("names the account and the reason, offers to try again, and the other account still works", async () => {
    github["1001"] = { status: 502, body: { error: "github_failed", message: "GitHub did not answer." } };
    show();
    expect((await screen.findByRole("alert")).textContent).toBe(
      t.repositoriesFailed("example-org", "GitHub did not answer."),
    );
    expect(router.refresh).not.toHaveBeenCalled();
    github["1001"] = [repo("example-org/store")];
    fireEvent.click(screen.getByRole("button", { name: t.tryAgain }));
    await screen.findByText("store");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads the page anew when the account is gone or suspended", async () => {
    github["1001"] = { status: 409, body: { error: "installation_suspended", message: "Suspended." } };
    show();
    await screen.findByRole("alert");
    expect(router.refresh).toHaveBeenCalled();
  });

  it("says what to do when the App has no repository there", async () => {
    github["1001"] = [];
    show();
    expect(await screen.findByText(t.noRepositories("example-org"))).toBeTruthy();
    expect(connect().disabled).toBe(true);
  });
});
