// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastProvider } from "@studio/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { integrationsText } from "../../lib/integrations-text";
import { storageText as t } from "../../lib/storage-text";
import { websiteText } from "../../lib/website-text";
import { IntegrationsManager } from "./integrations-manager";

const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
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
  storage: { chosen: null, repository: null, postsOnGithub: 0 },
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
// The help text belongs to the label, so a name only starts with the answer.
const radio = (label: string) => screen.getByRole("radio", { name: (name) => name.startsWith(label) });
const studio = () => radio(t.studio);
const github = () => radio(t.github);
const connect = () => screen.queryByRole("button", { name: integrationsText.connectGithub });

describe("where to store post data", () => {
  it("asks first: nothing is chosen, and GitHub's setup is not on the page", () => {
    show();
    expect((studio() as HTMLInputElement).checked).toBe(false);
    expect((github() as HTMLInputElement).checked).toBe(false);
    expect(connect()).toBeNull();
    expect(screen.queryByRole("button", { name: t.useStudio })).toBeNull();
  });

  it("recommends the database until somebody has chosen", () => {
    show();
    expect(studio().closest("label")!.textContent).toContain(t.recommended);
    expect(github().closest("label")!.textContent).not.toContain(t.recommended);
    cleanup();
    show({ storage: { ...base.storage, chosen: "github" } });
    expect(screen.queryByText(t.recommended)).toBeNull();
  });

  it("says how the website gets the posts, in words that need no explanation", () => {
    expect(t.studioHelp).toMatch(/website reads .*key/);
    expect(t.studioHelp).toMatch(/no GitHub account/);
    expect(t.githubHelp).toMatch(/Markdown file in your own repository/);
    expect(t.githubHelp).toMatch(/website is built from it/);
    expect(t.githubHelp).toMatch(/public repository everyone can read hidden posts/);
    expect(t.studioHelp + t.githubHelp).not.toMatch(/manifest|webhook|installation/i);
  });

  it("shows GitHub's setup once GitHub is chosen, and not with the own server", () => {
    show({ storage: { ...base.storage, chosen: "github" } });
    expect(connect()).not.toBeNull();
    cleanup();
    show({ storage: { ...base.storage, chosen: "studio" } });
    expect(connect()).toBeNull();
    expect(screen.getByRole("textbox", { name: t.addAppLabel })).toBeTruthy();
  });

  it("explains sites and products, and asks for one before the website", () => {
    const own = {
      storage: { ...base.storage, chosen: "studio" as const },
      website: { keys: 0, canManage: true },
    };
    show(own);
    expect(screen.getByText(integrationsText.appsIntro)).toBeTruthy();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings.indexOf(integrationsText.appsHeading)).toBeLessThan(
      headings.indexOf(websiteText.heading),
    );
    expect(headings).toContain(websiteText.heading);
    expect(screen.queryByRole("link", { name: websiteText.connect })).toBeNull();
  });

  it("saves the choice only when its button is pressed", async () => {
    const fetchMock = answer(200, { storage: "studio", posts: 0 });
    show();
    fireEvent.click(studio());
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: t.useStudio }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/posts-storage");
    expect(JSON.parse(String(init.body))).toEqual({ storage: "studio" });
  });

  it("says what a change does before it happens, and Cancel goes back", () => {
    show({ storage: { chosen: "github", repository: "example-org/example-store", postsOnGithub: 3 } });
    fireEvent.click(studio());
    const effect = screen.getByTestId("storage-effect").textContent;
    expect(effect).toContain("3 posts are copied into this Studio");
    expect(effect).toContain("example-org/example-store is disconnected");
    fireEvent.click(screen.getByRole("button", { name: t.cancel }));
    expect((github() as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByTestId("storage-effect")).toBeNull();
  });

  it("keeps the choice and shows the reason when the Studio refuses", async () => {
    answer(409, { error: "x", message: "Not possible now." });
    show();
    fireEvent.click(studio());
    fireEvent.click(screen.getByRole("button", { name: t.useStudio }));
    expect(await screen.findByText("Not possible now.")).toBeTruthy();
    expect((studio() as HTMLInputElement).checked).toBe(true);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("cannot be changed without the permission", () => {
    show({ canGithub: false, canAddApps: false, storage: { ...base.storage, chosen: "studio" } });
    expect(studio().closest("fieldset:disabled") !== null || (studio() as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(screen.getByText(t.noPermission)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: t.addAppLabel })).toBeNull();
  });
});
