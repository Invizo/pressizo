// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@studio/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { integrationsText as t } from "../../lib/integrations-text";
import { IntegrationsManager } from "./integrations-manager";

const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeEach(() => {
  // jsdom has no layout; the repository list asks for this.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

type Props = Parameters<typeof IntegrationsManager>[0];
const base: Props = {
  csrfToken: "t",
  configured: false,
  canGithub: true,
  canApps: true,
  canTerms: true,
  connection: null,
  accounts: [],
  timeZone: "Europe/Berlin",
  canInstall: true,
  outcome: null,
  appsError: null,
  appsCheckedAt: null,
  apps: [],
  skipped: [],
  canSetup: true,
  setup: { source: "none", slug: null, updatedAt: null, webhookActive: null },
  webhookWillBeActive: true,
  createProblem: null,
  site: null,
  storage: { chosen: "github", repository: null, postsOnGithub: 0 },
  website: null,
  canAddApps: true,
};
const show = (over: Partial<Props> = {}) =>
  render(
    <ToastProvider>
      <IntegrationsManager {...base} {...over} />
    </ToastProvider>,
  );
const answer = (status: number, body: unknown) => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const stops = () => within(screen.getByTestId("connection-map")).getAllByRole("listitem");
const links = () =>
  [...screen.getByTestId("connection-map").querySelectorAll("[data-link]")].map((el) =>
    el.getAttribute("data-link"),
  );
const stored: Props["setup"] = {
  source: "stored",
  slug: "pressizo",
  updatedAt: "21 Dec 2026, 10:00",
  webhookActive: true,
};
const connection: NonNullable<Props["connection"]> = {
  repository: "example-org/example-store",
  branch: "main",
  status: "connected",
  lastCheck: "21 Dec 2026, 10:05",
  lastError: null,
  branches: ["main", "drafts"],
};
const account: Props["accounts"][number] = {
  id: "1001",
  login: "example-org",
  personal: false,
  approved: false,
  suspended: false,
  inUse: false,
};
const gridora = {
  slug: "gridora",
  name: "Gridora",
  blog: false,
  social: true,
  authors: false,
  inSite: true,
  holds: null,
  terms: [],
};

describe("the connection map", () => {
  it("says what comes next: GitHub, then an Owner's approval, then the repository", () => {
    const states = () => stops().map((s) => s.getAttribute("data-state"));
    const first = show();
    expect(states()).toEqual(["done", "next", "later"]);
    expect(stops()[1]!.textContent).toContain(t.mapGithubNext);
    first.unmount();
    // The App alone connects nothing: the button is still the next step.
    const appOnly = show({ configured: true, setup: stored });
    expect(states()).toEqual(["done", "next", "later"]);
    appOnly.unmount();
    const waiting = show({ configured: true, setup: stored, accounts: [account] });
    expect(stops()[1]!.textContent).toContain("example-org");
    expect(stops()[2]!.textContent).toContain(t.mapRepositoryWaiting);
    waiting.unmount();
    show({ configured: true, setup: stored, accounts: [{ ...account, approved: true }] });
    expect(stops()[2]!.textContent).toContain(t.mapRepositoryNext);
  });

  it("speaks of GitHub, not of an App", () => {
    for (const over of [
      {},
      { configured: true, setup: stored },
      { configured: true, setup: stored, connection },
    ]) {
      const view = show(over);
      expect(screen.getByTestId("connection-map").textContent).not.toMatch(/\bApp\b/);
      view.unmount();
    }
  });

  it("is joined up when connected and broken when access is lost, in words as well as in colour", () => {
    const view = show({ configured: true, setup: stored, connection });
    expect(links()).toEqual(["joined", "joined"]);
    expect(screen.getByTestId("github-status").textContent).toBe(t.statusConnected);
    view.unmount();
    show({ configured: true, setup: stored, connection: { ...connection, status: "disconnected" } });
    expect(links()).toEqual(["joined", "broken"]);
    expect(stops()[2]!.textContent).toContain("example-org/example-store, no access");
    expect(screen.getByTestId("github-status").textContent).toBe(t.statusDisconnected);
  });
});

describe("no apps yet", () => {
  it("does not send anyone to GitHub before it is decided where posts are stored", () => {
    const view = show({ storage: { ...base.storage, chosen: null } });
    expect(view.container.textContent).toContain(t.appsEmptyUndecided);
    expect(view.container.textContent).not.toContain(t.connectGithub);
    view.unmount();
    expect(show().container.textContent).toContain(t.appsEmptyBody);
  });
});

describe("an app's switches", () => {
  it("save at once and stay on", async () => {
    const fetchMock = answer(200, {});
    show({ configured: true, setup: stored, connection, apps: [gridora] });
    const blog = screen.getByRole("switch", { name: t.appBlog }) as HTMLInputElement;
    expect(blog.checked).toBe(false);
    fireEvent.click(blog);
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/apps/gridora");
    expect(JSON.parse(String(init.body))).toEqual({ blog: true });
    expect(blog.checked).toBe(true);
  });

  it("answer on their own: Social can change while Blog is still being saved", async () => {
    let finishBlog = () => {};
    const fetchMock = vi.fn((_path: string, init: RequestInit) =>
      String(init.body).includes("blog")
        ? new Promise<Response>((resolve) => (finishBlog = () => resolve(new Response("{}"))))
        : Promise.resolve(new Response("{}")),
    );
    vi.stubGlobal("fetch", fetchMock);
    show({ configured: true, setup: stored, connection, apps: [gridora] });
    const [blog, social] = screen.getAllByRole("switch") as [HTMLInputElement, HTMLInputElement];
    fireEvent.click(blog);
    fireEvent.click(social);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
      { blog: true },
      { social: false },
    ]);
    finishBlog();
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(2));
    expect([blog.checked, social.checked]).toEqual([true, false]);
  });

  it("go back when the change is refused", async () => {
    answer(403, { message: "Not allowed." });
    show({ configured: true, setup: stored, connection, apps: [gridora] });
    const social = screen.getByRole("switch", { name: t.appSocial }) as HTMLInputElement;
    fireEvent.click(social);
    await screen.findByText("Not allowed.");
    expect(social.checked).toBe(true);
  });

  it("are off limits without the permission, or once the app left the site", () => {
    const view = show({ configured: true, connection, apps: [gridora], canApps: false });
    for (const s of screen.getAllByRole("switch")) expect((s as HTMLInputElement).disabled).toBe(true);
    view.unmount();
    show({ configured: true, connection, apps: [{ ...gridora, inSite: false, holds: null }] });
    for (const s of screen.getAllByRole("switch")) expect((s as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(t.appGone)).toBeTruthy();
  });
});
