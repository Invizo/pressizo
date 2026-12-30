// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountsText as t } from "../../lib/accounts-text";
import { AccountsManager, type AccountItem, type PendingItem } from "./accounts-manager";
import { writeProgress } from "./setup-progress";
import { networkView as network, setupView } from "./testing";

const refresh = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }) }));

beforeEach(() => {
  localStorage.clear();
  refresh.mockClear();
  replace.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const APPS = [
  { slug: "gridora", name: "Gridora" },
  { slug: "odoosync", name: "OdooSync" },
];
const account = (over: Partial<AccountItem> = {}): AccountItem => ({
  id: "a1",
  network: "x",
  networkName: "X",
  kind: "profile",
  name: "Example",
  handle: "@example",
  picture: null,
  status: "connected",
  company: false,
  manageable: true,
  apps: ["gridora"],
  connectedByName: "Sam",
  paused: 0,
  ...over,
});

function show(over: Partial<ComponentProps<typeof AccountsManager>> = {}) {
  const props: ComponentProps<typeof AccountsManager> = {
    csrfToken: "t",
    networks: [network("x", { ready: true })],
    accounts: [],
    apps: APPS,
    canCompany: true,
    canWrite: true,
    pending: null,
    banner: null,
    ...over,
  };
  const page = (p: typeof props) => (
    <ToastProvider>
      <AccountsManager {...p} />
    </ToastProvider>
  );
  const view = render(page(props));
  return { again: (next: Partial<typeof props>) => view.rerender(page({ ...props, ...next })) };
}

const row = (id: string) => within(screen.getByTestId(`network-${id}`));
/** The button that says what an account posts for, and opens the ticks. */
const answer = (name = "Example") =>
  screen.getByRole("button", { name: new RegExp(`^${name} on .+ posts for .+\\. Change$`) });
const openTicks = (name?: string) => fireEvent.click(answer(name));
const tick = (app: string, name = "Example") =>
  screen.getByRole<HTMLInputElement>("checkbox", { name: new RegExp(`^${name} on .+ posts for ${app}$`) });
const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200 });
const sent = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.map(([url, init]) => [
    (init as RequestInit).method,
    url,
    (init as RequestInit).body ? JSON.parse((init as RequestInit).body as string) : undefined,
  ]);
const openMenu = (name: string) =>
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter", code: "Enter" });

describe("a network that is not set up, seen by an Owner", () => {
  it("says what to know before starting, how much there is to do, and offers the setup", () => {
    show({ networks: [network("x"), network("linkedin", { ready: true })] });
    const x = row("x");
    expect(x.getByText(/X charges for each use of its API/)).toBeTruthy();
    expect(x.getByText("Set up needed, 3 steps")).toBeTruthy();
    expect(x.getByRole("button", { name: "Set up X" })).toBeTruthy();
    expect(x.queryByRole("button", { name: /^Connect/ })).toBeNull();
    expect(row("linkedin").getByRole("button", { name: "Connect LinkedIn" })).toBeTruthy();
  });

  it("never promises that it is quick, and never names server settings", () => {
    show({ networks: [network("x"), network("linkedin"), network("facebook"), network("youtube")] });
    expect(document.body.textContent).not.toMatch(/few minutes|server settings|META_APP_ID/i);
  });

  it("shows Facebook and Instagram as one setup, because one Meta app covers both", () => {
    show({ networks: [network("facebook"), network("instagram"), network("x")] });
    const both = row("facebook");
    expect(both.getAllByTestId("network-name").map((n) => n.textContent)).toEqual(["Facebook", "Instagram"]);
    expect(screen.queryByTestId("network-instagram")).toBeNull();
    fireEvent.click(both.getByRole("button", { name: "Set up both, Facebook and Instagram" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole<HTMLInputElement>("radio", { name: /^Facebook and Instagram/ }).checked).toBe(
      true,
    );
  });

  it("shows the steps already ticked in this browser", () => {
    const x = network("x");
    writeProgress(x.guide!, { kind: null, ticks: { app: ["app", "auth"] } });
    show({ networks: [x] });
    expect(row("x").getByText("2 of 3 steps done")).toBeTruthy();
    expect(row("x").getByRole("button", { name: "Continue setup of X" }).textContent).toBe("Continue setup");
  });

  it("follows the popup while steps are ticked in it", () => {
    show({ networks: [network("x")] });
    fireEvent.click(row("x").getByRole("button", { name: "Set up X" }));
    fireEvent.click(screen.getByRole("button", { name: "Done, next step" }));
    expect(row("x").getByText("1 of 3 steps done")).toBeTruthy();
  });

  it("asks for the values again when the saved ones can no longer be read", () => {
    show({ networks: [network("x", { setup: setupView({ source: "stored", unreadable: true }) })] });
    expect(row("x").getByText(/can no longer be read/)).toBeTruthy();
    expect(row("x").getByRole("button", { name: "Set up X" })).toBeTruthy();
  });
});

describe("a member who cannot set up", () => {
  const member = { canSetup: false, setup: null, guide: null };

  it("is told to ask an Owner and gets no setup button", () => {
    show({
      networks: [
        network("facebook", member),
        network("instagram", member),
        network("linkedin", { ...member, ready: true }),
      ],
    });
    expect(screen.getByTestId("ask-owner-facebook").textContent).toContain(
      "Ask an Owner to set up Facebook and Instagram.",
    );
    expect(screen.queryByRole("button", { name: /set up/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Connect LinkedIn" })).toBeTruthy();
    expect(screen.queryByTestId("developer-apps")).toBeNull();
  });
});

describe("networks that are set up", () => {
  it("one waiting for its first account has the filled button; several have none", () => {
    show({ networks: [network("x", { ready: true }), network("linkedin")] });
    expect(screen.getByRole("button", { name: "Connect X" }).className).toContain("bg-primary");
    cleanup();
    show({ networks: [network("x", { ready: true }), network("linkedin", { ready: true })] });
    for (const name of ["Connect X", "Connect LinkedIn"])
      expect(screen.getByRole("button", { name }).className).not.toContain("bg-primary");
  });

  it("their developer apps can be changed at the foot of the panel, Meta once for both", () => {
    show({
      networks: [
        network("x", { ready: true }),
        network("facebook", { ready: true }),
        network("instagram", { ready: true }),
        network("linkedin"),
      ],
    });
    expect(screen.getAllByRole("button", { name: /^Change .+ setup$/ }).map((b) => b.textContent)).toEqual([
      "X",
      "Facebook and Instagram",
    ]);
  });

  it("say how many accounts they have, stay in the same place, and take one more", () => {
    show({
      networks: [network("x", { ready: true }), network("linkedin", { ready: true })],
      accounts: [account(), account({ id: "a2", name: "Second" })],
    });
    expect(row("x").getByText("2 accounts")).toBeTruthy();
    expect(row("x").getByRole("button", { name: "Connect another X account" })).toBeTruthy();
    expect(row("linkedin").getByText("Ready to connect")).toBeTruthy();
    // With accounts on the page no network is the one next step.
    expect(row("linkedin").getByRole("button", { name: "Connect LinkedIn" }).className).not.toContain(
      "bg-primary",
    );
  });

  it("Connect lists what happens next and what the Studio asks for before leaving", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Connect X" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByTestId("connect-steps").children).toHaveLength(3);
    expect(dialog.getByText("Post on your behalf")).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Continue to X" })).toBeTruthy();
  });

  it("Bluesky asks for a handle and an app password, never for a developer app", () => {
    show({
      networks: [
        network("bluesky", { ready: true, needsApp: false, canSetup: false, setup: null, guide: null }),
      ],
    });
    expect(screen.queryByText(/Set up/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect Bluesky" }));
    expect(screen.getByLabelText("Bluesky handle")).toBeTruthy();
    expect(screen.getByLabelText("App password")).toBeTruthy();
  });
});

describe("a connected account", () => {
  it("says what it is and what it posts for, and ticks those apps", () => {
    show({ accounts: [account()] });
    const line = within(screen.getByTestId("account-row"));
    expect(line.getByText("Profile, @example")).toBeTruthy();
    expect(line.getByTestId("account-status").textContent).toBe("Connected");
    expect(line.getByRole("button", { name: "Example on X posts for Gridora. Change" })).toBe(answer());
    expect(screen.queryByRole("checkbox")).toBeNull();
    openTicks();
    expect([tick("Gridora").checked, tick("OdooSync").checked, tick("the whole company").checked]).toEqual([
      true,
      false,
      false,
    ]);
    expect(screen.getByTestId("accounts-lead").textContent).toBe("1 account on 1 network. It can post.");
  });

  it("shows its picture, and the first letter when there is none or it does not load", () => {
    show({
      accounts: [account({ picture: "/picture-of-a1" }), account({ id: "a2", name: "Second", network: "x" })],
    });
    expect(screen.getByText("S")).toBeTruthy();
    fireEvent.error(document.querySelector('img[src="/picture-of-a1"]')!);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("E")).toBeTruthy();
  });

  it("names the first app and counts the others, so the answer always fits", () => {
    show({ accounts: [account({ apps: ["gridora", "odoosync"], company: true })] });
    expect(answer().getAttribute("aria-label")).toBe("Example on X posts for Gridora and 2 more. Change");
    expect(answer().textContent).toContain("and 2 more");
  });

  it("says that its queue is paused only when others are not, because the first line says it for all", () => {
    show({ accounts: [account({ queuePaused: true }), account({ id: "a2" })] });
    expect(screen.getAllByText("Queue paused")).toHaveLength(1);
    cleanup();
    show({ accounts: [account({ queuePaused: true }), account({ id: "a2", queuePaused: true })] });
    expect(screen.queryByText("Queue paused")).toBeNull();
  });

  it("does not claim that an account posts while its queue is paused, and leads to the queue", () => {
    const lead = () => screen.getByTestId("accounts-lead").textContent;
    show({ accounts: [account({ queuePaused: true })] });
    expect(lead()).toBe("1 account on 1 network. Its queue is paused, so posts wait. Open the queue");
    expect(screen.getByRole("link", { name: "Open the queue" }).getAttribute("href")).toBe("/queue");
    cleanup();
    show({ accounts: [account({ queuePaused: true }), account({ id: "a2" })] });
    expect(lead()).toContain("1 of 2 queues is paused, so posts wait there.");
    cleanup();
    show({ accounts: [account({ queuePaused: true }), account({ id: "a2", queuePaused: true })] });
    expect(lead()).toContain("All queues are paused, so posts wait.");
    cleanup();
    show({ accounts: [account({ status: "reconnect_needed" }), account({ id: "a2", queuePaused: true })] });
    expect(lead()).toContain("needs a new sign-in");
    expect(lead()).toContain("1 of 2 queues is paused");
  });

  it("saves a tick at once, says so, and Undo puts it back", async () => {
    const fetch = vi.fn(async () => ok());
    vi.stubGlobal("fetch", fetch);
    show({ accounts: [account()] });
    openTicks();
    fireEvent.click(tick("OdooSync"));
    expect(tick("OdooSync").checked).toBe(true);
    await screen.findByText("Example on X now posts for OdooSync.");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText("Example on X no longer posts for OdooSync.");
    expect(tick("OdooSync").checked).toBe(false);
    expect(sent(fetch)).toEqual([
      ["PATCH", "/api/accounts/a1", { apps: ["gridora", "odoosync"], company: false }],
      ["PATCH", "/api/accounts/a1", { apps: ["gridora"], company: false }],
    ]);
  });

  it("Escape closes the ticks even while the message about the last one is shown", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok()),
    );
    show({ accounts: [account()] });
    openTicks();
    fireEvent.click(tick("OdooSync"));
    await screen.findByText("Example on X now posts for OdooSync.");
    fireEvent.keyDown(tick("OdooSync"), { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(answer()));
  });

  it("sends quick ticks one after the other, so the last one always wins", async () => {
    const answers: (() => void)[] = [];
    const fetch = vi.fn(() => new Promise<Response>((resolve) => answers.push(() => resolve(ok()))));
    vi.stubGlobal("fetch", fetch);
    show({ accounts: [account()] });
    openTicks();
    fireEvent.click(tick("OdooSync"));
    fireEvent.click(tick("the whole company"));
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => answers[0]!());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await act(async () => answers[1]!());
    expect(sent(fetch)[1]![2]).toEqual({ apps: ["gridora", "odoosync"], company: true });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("puts the tick back and says why when the Studio refuses it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "That app is not yours." }), { status: 403 })),
    );
    show({ accounts: [account()] });
    openTicks();
    fireEvent.click(tick("OdooSync"));
    expect((await screen.findByRole("alert")).textContent).toContain("That app is not yours.");
    expect(tick("OdooSync").checked).toBe(false);
  });

  it("keeps the last app and explains it instead of asking the server", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    show({ accounts: [account()] });
    openTicks();
    fireEvent.click(tick("Gridora"));
    expect(tick("Gridora").checked).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain(
      "Example needs at least one app or the whole company.",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("takes over what someone else changed when the page loads again", () => {
    const { again } = show({ accounts: [account()] });
    openTicks();
    again({ accounts: [account({ apps: ["odoosync"] })] });
    expect([tick("Gridora").checked, tick("OdooSync").checked]).toEqual([false, true]);
  });

  it("keeps the tick of an app whose social posting was switched off while an account still posts for it", () => {
    show({
      accounts: [account({ apps: ["gridora", "oldapp"] })],
      apps: [...APPS, { slug: "oldapp", name: "Old app", off: true }],
    });
    openTicks();
    expect(tick("Old app").checked).toBe(true);
    expect(screen.getByText("Old app").textContent).toContain("Social is off");
  });

  it("a member with some apps sees only those, and not the company", () => {
    show({ accounts: [account()], apps: [APPS[0]!], canCompany: false });
    openTicks();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(tick("Gridora"));
    expect(screen.getByRole("alert").textContent).toContain("Example needs at least one app.");
  });

  it("stays listed when its network is no longer offered, without a way to add another", () => {
    show({
      networks: [network("x", { ready: true }), network("threads", { ready: true, offered: false })],
      accounts: [account({ id: "t1", network: "threads", networkName: "Threads" })],
    });
    expect(within(screen.getByTestId("account-row")).getByText("Example")).toBeTruthy();
    expect(screen.queryByTestId("network-threads")).toBeNull();
    expect(screen.queryByRole("button", { name: /Threads account$/ })).toBeNull();
  });

  it("stays listed when the setup was removed, with the way to set it up again", () => {
    show({ networks: [network("x")], accounts: [account()] });
    expect(screen.getByTestId("account-row")).toBeTruthy();
    expect(row("x").getByRole("button", { name: "Set up X" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect another X account" })).toBeNull();
  });
});

describe("an account that lost its access", () => {
  const broken = (paused: number) => account({ status: "reconnect_needed", paused });

  it("says how many posts wait, offers Reconnect, and the first line of the page leads there", () => {
    show({ accounts: [broken(3), account({ id: "a2", name: "Second" })] });
    expect(screen.getAllByTestId("account-status")[0]!.textContent).toBe("Reconnect needed");
    expect(screen.getByText(/3 queued posts are paused until you sign in again/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Reconnect Example" });
    const link = screen.getByRole("link", { name: "Example on X needs a new sign-in" });
    expect(link.getAttribute("href")).toBe(`#${button.id}`);
  });

  it("stands first in the list", () => {
    show({ accounts: [account({ id: "a2", name: "Second" }), broken(0)] });
    expect(within(screen.getAllByTestId("account-row")[0]!).getByText("Example")).toBeTruthy();
  });

  it("does not speak of paused posts when none are", () => {
    show({ accounts: [broken(0)] });
    expect(screen.queryByText(/queued post/)).toBeNull();
    expect(screen.getByText(/no longer accepts the saved access/)).toBeTruthy();
  });
});

describe("the More menu", () => {
  it("writes a post with this account, signs in again and disconnects", async () => {
    show({ accounts: [account()] });
    openMenu("More for Example on X");
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Write a post", "Sign in again", "Disconnect"]);
    expect(items[0]!.getAttribute("href")).toBe("/compose?account=a1");
    expect(screen.getByText("Connected by Sam")).toBeTruthy();
  });

  it("leaves Write a post out for a member who may not write", async () => {
    show({ accounts: [account()], canWrite: false });
    openMenu("More for Example on X");
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual([
      "Sign in again",
      "Disconnect",
    ]);
  });

  it.each(["Sign in again", "Disconnect"])("closing %s puts the focus back on More", async (item) => {
    show({ accounts: [account()] });
    openMenu("More for Example on X");
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "More for Example on X" })),
    );
  });

  it("Disconnect says what happens first, and only then does it", async () => {
    const fetch = vi.fn(async () => ok({ message: "Example is disconnected." }));
    vi.stubGlobal("fetch", fetch);
    show({ accounts: [account()] });
    openMenu("More for Example on X");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Disconnect" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Disconnect Example?" }));
    expect(dialog.getByText(/moves every queued post for this account back to drafts/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Disconnect account" }));
    await waitFor(() => expect(sent(fetch)).toEqual([["DELETE", "/api/accounts/a1", undefined]]));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});

describe("accounts found by a sign-in", () => {
  const target = (externalId: string, name: string, over = {}) => ({
    externalId,
    kind: "company_page",
    name,
    handle: null,
    picture: null,
    alreadyConnected: false,
    links: null,
    ...over,
  });
  const pending = (...targets: PendingItem["targets"]): PendingItem => ({
    id: "p1",
    network: "linkedin",
    networkName: "LinkedIn",
    targets,
  });
  const linkedin = [network("linkedin", { ready: true })];

  const card = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name: `Connect ${name}` });
  const confirmed = (accounts: unknown[]) => [["POST", "/api/accounts/pending/p1/confirm", { accounts }]];
  const answering = () => {
    const fetch = vi.fn(async () => ok({ accounts: [] }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("are cards with one thing to decide: connect it or not", () => {
    show({
      networks: linkedin,
      pending: pending(target("1", "Gridora"), target("2", "Example", { picture: "/picture-of-2" })),
    });
    const panel = within(screen.getByTestId("pending-panel"));
    expect(panel.getByRole("heading", { name: "LinkedIn found 2 accounts" })).toBe(document.activeElement);
    expect(panel.getAllByRole("checkbox")).toEqual([card("Gridora"), card("Example")]);
    expect(card("Gridora").checked).toBe(false);
    // A picture, or the first letter where the network has none.
    expect(document.querySelector('img[src="/picture-of-2"]')).toBeTruthy();
    expect(panel.getByText("G")).toBeTruthy();
  });

  it("show the first letter when the picture does not load", () => {
    show({ networks: linkedin, pending: pending(target("2", "Example", { picture: "/gone" })) });
    fireEvent.error(document.querySelector("img")!);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("E")).toBeTruthy();
  });

  it("a page named after a site posts for it, the others for the whole company, and the cards say so", async () => {
    const fetch = answering();
    show({ networks: linkedin, pending: pending(target("1", "Gridora"), target("2", "Example")) });
    expect(card("Gridora").getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("Posts for Gridora")).toBeTruthy();
    expect(screen.getByText("Posts for the whole company")).toBeTruthy();
    expect(screen.getByText(/You can change it in the list after connecting/)).toBeTruthy();
    fireEvent.click(card("Gridora"));
    fireEvent.click(card("Example"));
    fireEvent.click(screen.getByRole("button", { name: "Connect 2 accounts" }));
    await screen.findByText("2 accounts are connected.");
    expect(sent(fetch)).toEqual(
      confirmed([
        { externalId: "1", apps: ["gridora"], company: false },
        { externalId: "2", apps: [], company: true },
      ]),
    );
    expect(replace).toHaveBeenCalledWith("/accounts");
  });

  it("an account that is connected already keeps what it posts for", async () => {
    const fetch = answering();
    const links = { apps: ["odoosync"], company: true };
    show({
      networks: linkedin,
      pending: pending(target("1", "Gridora", { alreadyConnected: true, links })),
    });
    expect(screen.getByText(/Already connected/)).toBeTruthy();
    expect(screen.getByText("Posts for OdooSync and the whole company")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect 1 account" }));
    await waitFor(() => expect(sent(fetch)).toEqual(confirmed([{ externalId: "1", ...links }])));
  });

  it("says that nothing is chosen and goes to the first card", () => {
    const fetch = answering();
    show({ networks: linkedin, pending: pending(target("1", "Example"), target("2", "Second")) });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose at least one account to connect.");
    expect(document.activeElement).toBe(card("Example"));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("connects for the whole company when no app has social posting on", async () => {
    const fetch = answering();
    show({ networks: linkedin, apps: [], pending: pending(target("1", "Example")) });
    fireEvent.click(screen.getByRole("button", { name: "Connect 1 account" }));
    await waitFor(() =>
      expect(sent(fetch)).toEqual(confirmed([{ externalId: "1", apps: [], company: true }])),
    );
  });

  describe("for a member with some apps, who may not choose the whole company", () => {
    const scoped = { networks: linkedin, canCompany: false };

    it("the only app is taken", async () => {
      const fetch = answering();
      show({ ...scoped, apps: [APPS[1]!], pending: pending(target("1", "Example")) });
      expect(screen.queryByRole("combobox")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Connect 1 account" }));
      await waitFor(() =>
        expect(sent(fetch)).toEqual(confirmed([{ externalId: "1", apps: ["odoosync"], company: false }])),
      );
    });

    it("with several apps, one question is asked, and only for a chosen page without its own", async () => {
      const fetch = answering();
      show({ ...scoped, pending: pending(target("1", "Gridora"), target("2", "Example")) });
      fireEvent.click(card("Gridora"));
      expect(screen.queryByRole("combobox")).toBeNull();
      fireEvent.click(card("Example"));
      const question = screen.getByRole<HTMLSelectElement>("combobox", {
        name: "What does Example post for?",
      });
      fireEvent.click(screen.getByRole("button", { name: "Connect 2 accounts" }));
      expect(screen.getByRole("alert").textContent).toBe("Choose what Example posts for.");
      expect(document.activeElement).toBe(question);
      expect(fetch).not.toHaveBeenCalled();
      fireEvent.change(question, { target: { value: "odoosync" } });
      fireEvent.click(screen.getByRole("button", { name: "Connect 2 accounts" }));
      await waitFor(() =>
        expect(sent(fetch)).toEqual(
          confirmed([
            { externalId: "1", apps: ["gridora"], company: false },
            { externalId: "2", apps: ["odoosync"], company: false },
          ]),
        ),
      );
    });

    it("without an app nothing can be connected, and the page says whom to ask", () => {
      show({ ...scoped, apps: [], pending: pending(target("1", "Example")) });
      expect(screen.getByText(/Ask an Owner or Admin to turn it on/)).toBeTruthy();
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Connect 1 account" }).disabled).toBe(
        true,
      );
    });
  });
});

describe("an account of the whole company, for a member who works on some apps", () => {
  const company = (over: Partial<AccountItem> = {}) =>
    account({ company: true, manageable: false, apps: [], ...over });

  it("is listed with what it posts for, and offers a post but no change", async () => {
    show({ accounts: [company()], canCompany: false });
    expect(screen.getByTestId("account-row").textContent).toContain(t.company);
    expect(screen.getByText(t.companyOnly)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /posts for .+ Change$/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: t.moreFor("Example", "X") }));
    expect(await screen.findByRole("menuitem", { name: t.writePost })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: t.disconnect })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: t.signInAgain })).toBeNull();
  });

  it("says who can sign in again when the network refuses it", () => {
    show({ accounts: [company({ status: "reconnect_needed" })], canCompany: false });
    expect(screen.getByText(t.companyLost("X"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.reconnectButton("Example") })).toBeNull();
  });

  it("does not claim that nothing is connected when there is only nothing for their apps", () => {
    show({ accounts: [], canCompany: false });
    expect(screen.getByTestId("accounts-lead").textContent).toBe(t.leadReadyScoped);
  });
});
