// @vitest-environment jsdom
import { ToastProvider } from "@studio/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
    <ToastProvider>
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
      />
    </ToastProvider>,
  );
}

/** Answers like the Studio, and keeps what was stored. */
function studio(
  answer: (body: Record<string, unknown>, n: number) => Response | undefined = () => undefined,
) {
  const saves: Record<string, unknown>[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string | undefined) ?? "{}") as Record<string, unknown>;
      if (path.startsWith("/api/social/slots")) return Response.json({ next: null, days: [] });
      if (path !== "/api/social/posts") {
        sent.push({ path, body });
        return Response.json({ message: "Stopped here for the test." }, { status: 422 });
      }
      saves.push(body);
      return (
        answer(body, saves.length) ??
        Response.json({ id: body.id ?? "p9", revision: `r${saves.length}`, problems: [] })
      );
    }),
  );
  return { saves, sent };
}

beforeEach(() => {
  // jsdom has no layout, so it cannot scroll.
  Element.prototype.scrollIntoView = () => {};
  studio();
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
    expect(screen.getAllByText(t.paused)).toHaveLength(1);
    expect((screen.getByRole("checkbox", { name: /Example Shop/ }) as HTMLInputElement).disabled).toBe(false);
    expect(screen.queryByTestId("paused-note")).toBeNull();
  });

  it("says that the post will wait, once such an account is chosen", async () => {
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
    await userEvent.click(screen.getByRole("button", { name: t.linkLabel }));
    await userEvent.type(screen.getByRole("textbox", { name: t.linkLabel }), "https://example.com/hours");
    // jsdom cannot open another page; the click is what the test is about.
    const link = screen.getByRole("link", { name: t.connectAccount });
    link.addEventListener("click", (e) => e.preventDefault());
    await userEvent.click(link);
    await waitFor(() => expect(sessionStorage.length).toBe(1));
  };
  const text = () => (screen.getByLabelText(t.mainLabel) as HTMLTextAreaElement).value;

  it("is back in the form when the member returns, once", async () => {
    show();
    await write();
    cleanup();
    show({ accounts: [account] });
    expect(text()).toBe("New opening hours");
    expect((screen.getByRole("textbox", { name: t.linkLabel }) as HTMLInputElement).value).toBe(
      "https://example.com/hours",
    );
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
  const comment = async (words: string) => {
    await userEvent.click(screen.getByRole("button", { name: t.commentLabel }));
    await userEvent.type(screen.getByRole("textbox", { name: t.commentLabel }), words);
  };
  const facebook = { ...account, id: "a2", network: "facebook" as const, name: "Example Page" };

  it("counts it per network and shows it under that network's post", async () => {
    show({ accounts: [account], commentNetworks: ["linkedin"] });
    await userEvent.click(screen.getByRole("checkbox", { name: /Example/ }));
    expect(screen.queryByTestId("comment-counter-linkedin")).toBeNull();
    await comment("The guide");
    expect(screen.getByTestId("comment-counter-linkedin").textContent).toContain("9 / 1,250");
    expect(screen.getByTestId("preview-comment-linkedin").textContent).toContain("The guide");
    expect(screen.queryByTestId("comment-left-out")).toBeNull();
  });

  it("names the chosen networks that do not get it", async () => {
    show({ accounts: [account, facebook], commentNetworks: ["linkedin"] });
    await userEvent.click(screen.getByRole("checkbox", { name: /Example Page/ }));
    expect(screen.queryByTestId("comment-left-out")).toBeNull();
    await comment("The guide");
    expect(screen.getByTestId("comment-left-out").textContent).toBe(t.commentLeftOut(["Facebook"]));
    expect(screen.queryByTestId("preview-comment-facebook")).toBeNull();
  });
});

describe("a draft saves itself", () => {
  const save = async (over: Partial<ComponentProps<typeof Composer>> = {}) => {
    const { saves } = studio();
    show({ accounts: [account], ...over });
    await userEvent.type(screen.getByLabelText(t.mainLabel), "Hello");
    await waitFor(() => expect(saves).not.toHaveLength(0), { timeout: 4000 });
    return saves;
  };

  it("stores nothing for a page that was only opened, or for a chosen account alone", async () => {
    const { saves } = studio();
    show({ accounts: [account] });
    await userEvent.click(screen.getByRole("checkbox", { name: /Example/ }));
    await new Promise((done) => setTimeout(done, 1500));
    expect(saves).toHaveLength(0);
    expect(window.location.search).toBe("");
  });

  it("stores the text a moment after typing, says so, and gives the draft its address", async () => {
    const saves = await save();
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ id: null, mainText: "Hello" });
    await waitFor(() =>
      expect(screen.getByTestId("save-state").textContent).toMatch(/^Draft saved \d\d:\d\d$/),
    );
    expect(window.location.search).toBe("?post=p9");
  });

  it("sends the comment and the short links as they were set", async () => {
    const initial = { ...empty, link: "https://example.com", firstComment: "The guide", shortLinks: true };
    expect((await save({ initial, shortLinksWork: true }))[0]).toMatchObject({
      firstComment: "The guide",
      shortLinks: true,
    });
  });

  it("does not ask for short links that nobody outside could open, and says why", async () => {
    const saves = await save({ initial: { ...empty, link: "https://example.com", shortLinks: true } });
    expect(saves[0]).toMatchObject({ firstComment: null, shortLinks: false });
    const box = screen.getByRole("checkbox", { name: t.shortLinks }) as HTMLInputElement;
    expect([box.disabled, box.checked]).toEqual([true, false]);
    expect(screen.getByText(t.shortLinksOff)).toBeTruthy();
  });

  it("keeps the words when the Studio does not answer, and offers to save again", async () => {
    const { saves } = studio((_, n) =>
      n === 1 ? Response.json({ message: "Down." }, { status: 503 }) : undefined,
    );
    show({ accounts: [account] });
    await userEvent.type(screen.getByLabelText(t.mainLabel), "Hello");
    const again = await screen.findByRole("button", { name: t.save.again }, { timeout: 4000 });
    await userEvent.click(again);
    await waitFor(() => expect(screen.getByTestId("save-state").textContent).toMatch(/^Draft saved/));
    expect(saves.map((b) => b.mainText)).toEqual(["Hello", "Hello"]);
  });

  it("asks which version stays when the draft was changed elsewhere", async () => {
    const { saves } = studio((b) =>
      b.revision === "old"
        ? Response.json({ error: "conflict", message: "No." }, { status: 409 })
        : undefined,
    );
    show({ accounts: [account], initial: { ...empty, id: "p1", revision: "old", mainText: "Mine" } });
    await userEvent.type(screen.getByLabelText(t.mainLabel), "!");
    const choice = await screen.findByTestId("save-choice", {}, { timeout: 4000 });
    expect(choice.textContent).toContain(t.save.conflictTitle);
    expect(saves).toHaveLength(1);
    await userEvent.click(within(choice).getByRole("button", { name: t.save.conflictMine }));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).toMatchObject({ id: "p1", mainText: "Mine!" });
    expect(saves[1]!.revision).toBeUndefined();
    await waitFor(() => expect(screen.queryByTestId("save-choice")).toBeNull());
  });
});

describe("sending", () => {
  const x = { ...account, id: "a3", network: "x" as const, name: "Example" };
  const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("asks for an account first, then for words, and sends nothing", async () => {
    const { sent, saves } = studio();
    show({ accounts: [account] });
    await press(t.schedule);
    expect(screen.getByRole("alert").textContent).toBe(t.noAccountChosen);
    await userEvent.click(screen.getByRole("checkbox", { name: /Example/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    await press(t.schedule);
    expect(screen.getByTestId("composer-notice").textContent).toBe(t.nothingYet);
    expect([sent, saves]).toEqual([[], []]);
  });

  it("does not send what does not fit; one press cuts it for that network alone, one press takes it back", async () => {
    const { sent } = studio();
    const long = `${"The shop is open every day now. ".repeat(9)}Come by.`;
    show({
      accounts: [account, x],
      initial: {
        ...empty,
        id: "p1",
        revision: "r",
        mainText: long,
        accountIds: ["a1", "a3"],
        at: "2099-01-12T14:00",
      },
    });
    await press(t.schedule);
    expect(screen.getByTestId("composer-notice").textContent).toBe(t.blocked(1));
    expect(sent).toEqual([]);
    const box = screen.getByRole("textbox", { name: t.versionLabel("X") }) as HTMLTextAreaElement;
    const linkedIn = screen.getByRole("textbox", { name: t.versionLabel("LinkedIn") }) as HTMLTextAreaElement;
    await press(t.fix.cut.sentence);
    expect(box.value.length).toBeLessThanOrEqual(280);
    expect(box.value.endsWith(".")).toBe(true);
    expect(linkedIn.value).toBe(long);
    expect(screen.queryByTestId("needs-x")).toBeNull();
    await userEvent.click(
      screen.getByText(t.editor.undo, { selector: "[data-radix-collection-item] *, li *" }),
    );
    expect(box.value).toBe(long);
    expect(screen.getByTestId("needs-x")).toBeTruthy();
  });

  it("sends the chosen time after everything is stored, and shows the Studio's refusal", async () => {
    const { sent, saves } = studio();
    show({
      accounts: [account],
      initial: {
        ...empty,
        id: "p1",
        revision: "r",
        mainText: "Hi",
        accountIds: ["a1"],
        at: "2099-01-12T14:00",
      },
    });
    await userEvent.type(screen.getByLabelText(t.mainLabel), "!");
    await press(t.schedule);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(saves.at(-1)).toMatchObject({ mainText: "Hi!", revision: "r" });
    expect(sent[0]).toEqual({ path: "/api/social/posts/p1/queue", body: { at: "2099-01-12T14:00" } });
    expect((await screen.findByTestId("composer-notice")).textContent).toBe("Stopped here for the test.");
  });

  it("offers a member who cannot schedule only the way to an approver", () => {
    show({ accounts: [account], canSchedule: false });
    expect(screen.getByRole("button", { name: t.sendForApproval })).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.publishNow })).toBeNull();
  });
});

describe("a thread", () => {
  const x = { ...account, id: "a3", network: "x" as const };
  const initial = { ...empty, mainText: "First. ".repeat(60).trim(), accountIds: ["a3"] };

  it("turns a long text into parts that fit", async () => {
    show({ accounts: [x], commentNetworks: ["x"], initial });
    await userEvent.click(screen.getByRole("button", { name: t.fix.thread }));
    expect(screen.getByRole("textbox", { name: t.thread.part("X", 2) })).toBeTruthy();
    expect(screen.queryByTestId("needs-x")).toBeNull();
  });

  it("is not offered where this Studio may not answer its own posts", () => {
    show({ accounts: [x], commentNetworks: [], initial });
    expect(screen.queryByRole("button", { name: t.fix.thread })).toBeNull();
    expect(screen.queryByRole("button", { name: t.thread.add })).toBeNull();
  });
});
