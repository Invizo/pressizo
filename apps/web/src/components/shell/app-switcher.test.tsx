// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider, messages } from "@studio/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { storageText } from "../../lib/storage-text";
import { AppSwitcher } from "./app-switcher";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const choose = vi.fn();
const onNavigate = vi.fn();
vi.mock("./app-choice", () => ({ useAppChoice: () => ({ app: "", choose }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

type Props = Parameters<typeof AppSwitcher>[0];
const openMenu = (over: Partial<Props> = {}) => {
  render(
    <ToastProvider>
      <AppSwitcher
        apps={[{ slug: "paper-boat", name: "Paper Boat" }]}
        addApp="by-name"
        csrfToken="t"
        onNavigate={onNavigate}
        {...over}
      />
    </ToastProvider>,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "App: All apps" }), { key: "Enter" });
};
const item = () => screen.queryByRole("menuitem", { name: messages.shell.addApp });
const submit = (name: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: storageText.addAppLabel }), {
    target: { value: name },
  });
  fireEvent.click(screen.getByRole("button", { name: storageText.addApp }));
};
const answer = (status: number, body: unknown) => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("choosing an app", () => {
  it("chooses the one that is pressed", () => {
    openMenu();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Paper Boat" }));
    expect(choose).toHaveBeenCalledWith("paper-boat");
  });
});

describe("add new app in the app switcher", () => {
  it("adds the app, chooses it and opens Integrations, and closes the menu it stands in", async () => {
    const fetchMock = answer(200, { slug: "empty-shelf", name: "Empty Shelf" });
    openMenu();
    fireEvent.click(item()!);
    submit("Empty Shelf");
    await waitFor(() => expect(choose).toHaveBeenCalledWith("empty-shelf", "/integrations"));
    expect(choose).toHaveBeenCalledOnce();
    expect(onNavigate).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/apps");
    expect(JSON.parse(String(init.body))).toEqual({ name: "Empty Shelf" });
    expect(router.refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "App: All apps" })),
    );
  });

  it("does the same with the first app", async () => {
    answer(200, { slug: "empty-shelf", name: "Empty Shelf" });
    openMenu({ apps: [] });
    fireEvent.click(item()!);
    submit("Empty Shelf");
    await waitFor(() => expect(choose).toHaveBeenCalledWith("empty-shelf", "/integrations"));
    expect(choose).toHaveBeenCalledOnce();
    expect(onNavigate).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each([[[]], [[{ slug: "tin-kite", name: "Tin Kite" }]]])(
    "stays open with the reason when the Studio refuses",
    async (apps) => {
      answer(409, { error: "name", message: "There is already an app." });
      openMenu({ apps });
      fireEvent.click(item()!);
      submit("Paper Boat");
      expect(await screen.findByText("There is already an app.")).toBeTruthy();
      expect(choose).not.toHaveBeenCalled();
    },
  );

  it("says where to add one while apps cannot be added by name", () => {
    openMenu({ addApp: "elsewhere" });
    fireEvent.click(item()!);
    expect(screen.getByText(messages.shell.addAppElsewhere)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("link", { name: messages.actions.openIntegrations }).getAttribute("href")).toBe(
      "/integrations",
    );
  });

  it("is not shown to someone who may not add apps", () => {
    openMenu({ addApp: null });
    expect(screen.getByRole("menuitemradio", { name: "Paper Boat" })).toBeTruthy();
    expect(item()).toBeNull();
  });

  it("does not send an empty Studio on its own server to GitHub", () => {
    openMenu({ apps: [] });
    expect(item()).not.toBeNull();
    expect(screen.queryByText(messages.shell.noApps)).toBeNull();
  });
});
