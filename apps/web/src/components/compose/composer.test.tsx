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

describe("an account whose queue is paused", () => {
  const paused = { ...account, name: "Example Shop", paused: true };
  const other = { ...account, id: "a2", name: "Example Blog" };

  it("says so at the account, which can still be chosen", () => {
    show({ accounts: [paused, other] });
    expect(screen.getAllByText(t.queuePaused)).toHaveLength(1);
    expect((screen.getByRole("checkbox", { name: /Example Shop/ }) as HTMLInputElement).disabled).toBe(false);
    expect(screen.queryByTestId("paused-note")).toBeNull();
  });

  it("says at the send buttons that the post will wait, once such an account is chosen", async () => {
    show({ accounts: [paused, other] });
    await userEvent.click(screen.getByRole("checkbox", { name: /Example Blog/ }));
    expect(screen.queryByTestId("paused-note")).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: /Example Shop/ }));
    const note = screen.getByTestId("paused-note");
    expect(note.textContent).toContain("Example Shop");
    expect(note.textContent).not.toContain("Example Blog");
    expect(screen.getByRole("link", { name: t.pausedLink }).getAttribute("href")).toBe("/queue");
  });

  it("tells a member who cannot resume it who can, without the link", async () => {
    show({ accounts: [paused], canAccounts: false });
    await userEvent.click(screen.getByRole("checkbox", { name: /Example Shop/ }));
    expect(screen.getByTestId("paused-note").textContent).toContain(t.pausedOthers);
    expect(screen.queryByRole("link", { name: t.pausedLink })).toBeNull();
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

describe("a first comment", () => {
  const facebook = { ...account, id: "a2", network: "facebook" as const, name: "Example Page" };

  it("counts it per network and shows it under that network's post", async () => {
    show({ accounts: [account], commentNetworks: ["linkedin"] });
    await userEvent.click(screen.getByRole("checkbox", { name: /Example/ }));
    expect(screen.queryByTestId("comment-counter-linkedin")).toBeNull();
    await userEvent.type(screen.getByLabelText(t.commentLabel), "The guide");
    expect(screen.getByTestId("comment-counter-linkedin").textContent).toContain("9 / 1,250");
    expect(screen.getByTestId("preview-comment-linkedin").textContent).toContain("The guide");
    expect(screen.queryByTestId("comment-left-out")).toBeNull();
  });

  it("names the chosen networks that do not get it", async () => {
    show({ accounts: [account, facebook], commentNetworks: ["linkedin"] });
    await userEvent.click(screen.getByRole("checkbox", { name: /Example Page/ }));
    expect(screen.queryByTestId("comment-left-out")).toBeNull();
    await userEvent.type(screen.getByLabelText(t.commentLabel), "The guide");
    expect(screen.getByTestId("comment-left-out").textContent).toBe(t.commentLeftOut(["Facebook"]));
    expect(screen.queryByTestId("preview-comment-facebook")).toBeNull();
  });
});

describe("what a draft saves about the comment and the links", () => {
  const save = async (over: Partial<ComponentProps<typeof Composer>>) => {
    const fetched = vi.fn(async (_path: string, _init: RequestInit) => Response.json({ id: "p1" }));
    vi.stubGlobal("fetch", fetched);
    show({ accounts: [account], ...over });
    await userEvent.type(screen.getByLabelText(t.mainLabel), "Hello");
    await userEvent.click(screen.getByRole("button", { name: t.saveDraft }));
    return JSON.parse(fetched.mock.calls[0]![1].body as string) as Record<string, unknown>;
  };

  it("sends both as they were set", async () => {
    const initial = { ...empty, firstComment: "The guide", shortLinks: true };
    expect(await save({ initial, shortLinksWork: true })).toMatchObject({
      firstComment: "The guide",
      shortLinks: true,
    });
  });

  it("does not ask for short links that nobody outside could open, and says why", async () => {
    const body = await save({ initial: { ...empty, shortLinks: true } });
    expect(body).toMatchObject({ firstComment: null, shortLinks: false });
    const box = screen.getByRole("checkbox", { name: t.shortLinks }) as HTMLInputElement;
    expect([box.disabled, box.checked]).toEqual([true, false]);
    expect(screen.getByText(t.shortLinksOff)).toBeTruthy();
  });
});
