// @vitest-environment jsdom
import type { Holding } from "@studio/core/apps/holdings";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { integrationsText as t } from "../../lib/integrations-text";
import { websiteText } from "../../lib/website-text";
import { AppCard } from "./app-cards";
import { YourWebsite } from "./your-website";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const answer = (status: number, body: unknown) => {
  const calls = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", calls);
  return calls;
};
const show = (holds: Holding[] | null) =>
  render(
    <ToastProvider>
      <AppCard
        app={{
          slug: "shop",
          name: "Shop",
          blog: false,
          social: false,
          authors: false,
          inSite: true,
          holds,
          terms: [],
        }}
        canApps={holds !== null}
        canTerms
        csrfToken="csrf"
      />
    </ToastProvider>,
  );
const button = () => screen.queryByRole("button", { name: t.removeAppLabel("Shop") });
const open = async () => {
  await userEvent.click(button()!);
  return screen.getByRole("dialog");
};

describe("removing an app", () => {
  it("asks first, sends the removal and says it is done", async () => {
    const calls = answer(200, { name: "Shop" });
    show([]);
    const dialog = await open();
    expect(dialog.textContent).toContain(t.removeAppTitle("Shop"));
    expect(dialog.textContent).toContain(t.removeAppBack);
    expect(calls).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: t.removeAppLabel("Shop") }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(calls).toHaveBeenCalledWith("/api/apps/shop", expect.objectContaining({ method: "DELETE" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(t.appRemoved("Shop"))).toBeTruthy();
  });

  it("names what an app still holds and offers no removal", async () => {
    show([
      { kind: "posts", count: 10 },
      { kind: "keys", count: 1 },
    ]);
    const dialog = await open();
    expect(dialog.textContent).toContain(t.keptTitle("Shop"));
    expect([...dialog.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Blog posts10",
      "Website keys1",
    ]);
    expect(screen.queryByRole("button", { name: t.removeAppLabel("Shop") })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: t.keepApp("Shop") }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it("shows what came in since the page was opened, and any other refusal, in the window", async () => {
    answer(409, { error: "app_in_use", message: "In use", holds: [{ kind: "posts", count: 1 }] });
    show([]);
    await open();
    await userEvent.click(screen.getByRole("button", { name: t.removeAppLabel("Shop") }));
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(t.keptTitle("Shop")));
    cleanup();
    answer(409, { error: "app_from_site", message: "The repository still lists it." });
    show([]);
    await open();
    await userEvent.click(screen.getByRole("button", { name: t.removeAppLabel("Shop") }));
    expect((await screen.findByRole("alert")).textContent).toBe("The repository still lists it.");
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("is not offered to a member who may not change apps", () => {
    show(null);
    expect(button()).toBeNull();
  });
});

describe("your website, on Integrations", () => {
  it("leads an Owner to the first key, and later to the keys", () => {
    render(<YourWebsite keys={0} canManage ready />);
    expect(screen.getByRole("link", { name: websiteText.connect }).getAttribute("href")).toBe(
      "/api-and-mcp/website",
    );
    cleanup();
    render(<YourWebsite keys={2} canManage ready={false} />);
    expect(screen.getByText("2 websites have a key for the published posts.")).toBeTruthy();
    expect(screen.getByRole("link", { name: websiteText.manage })).toBeTruthy();
  });
  it("asks for a site first while none can have a key", () => {
    render(<YourWebsite keys={0} canManage ready={false} />);
    expect(screen.getByText(websiteText.siteFirst)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("says that the websites get no posts while access is paused", () => {
    render(<YourWebsite keys={1} paused canManage ready />);
    expect(screen.getByText(websiteText.readersPaused)).toBeTruthy();
    cleanup();
    render(<YourWebsite keys={0} paused canManage ready />);
    expect(screen.queryByText(websiteText.readersPaused)).toBeNull();
    cleanup();
    render(<YourWebsite keys={1} paused canManage={false} ready />);
    expect(screen.queryByText(websiteText.readersPaused)).toBeNull();
  });
  it("tells everybody else who can do it, without a number", () => {
    render(<YourWebsite keys={2} canManage={false} ready />);
    expect(screen.getByText(websiteText.ownerConnects)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("renaming an app", () => {
  it("sends the new name and says how the app is called now", async () => {
    const calls = answer(200, { slug: "shop", name: "Corner shop" });
    show([]);
    await userEvent.click(screen.getByRole("button", { name: t.renameAppLabel("Shop") }));
    const field = screen.getByLabelText<HTMLInputElement>(t.appName);
    expect(field.value).toBe("Shop");
    await userEvent.clear(field);
    await userEvent.type(field, "Corner shop{Enter}");
    await screen.findByText(t.appRenamed("Corner shop"));
    expect(calls).toHaveBeenCalledWith("/api/apps/shop", expect.objectContaining({ method: "PATCH" }));
  });

  it("is not offered where the repository says which apps there are", () => {
    show(null);
    expect(screen.queryByRole("button", { name: t.renameAppLabel("Shop") })).toBeNull();
  });
});
