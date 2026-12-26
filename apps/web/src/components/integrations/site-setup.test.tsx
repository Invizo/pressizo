// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SITE_PRESETS } from "@studio/core/site/presets";
import { REGISTRY_SITE, SINGLE_SITE } from "@studio/core/testing/site";
import { ToastProvider } from "@studio/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { siteText as t } from "../../lib/site-text";
import { SiteSetup, type SiteSetupView } from "./site-setup";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const show = (over: Partial<SiteSetupView> = {}) =>
  render(
    <ToastProvider>
      <SiteSetup csrfToken="t" site={{ profile: null, fixedUrl: null, branch: "main", ...over }} />
    </ToastProvider>,
  );
const answer = (status: number, body: unknown) => {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
const sent = (fetchMock: ReturnType<typeof answer>) => JSON.parse(String(fetchMock.mock.calls[0]![1].body));
const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => fireEvent.change(input(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: t.save }));

describe("a site that is not set up", () => {
  it("opens the form with the branch filled in, says what a hidden post needs, and names no site", () => {
    const { container } = show();
    expect(screen.getByTestId("site-status").textContent).toBe(t.notSetUp);
    expect(input(t.siteBranch).value).toBe("main");
    expect(input(t.siteUrl).value).toBe("");
    expect(container.textContent).toContain(t.hiddenNote);
    expect(screen.queryByRole("button", { name: t.cancel })).toBeNull();
  });

  it("fills in the places of a site builder, keeps the address, and sends the whole setup", async () => {
    const fetchMock = answer(200, { posts: 2, readError: null });
    show();
    type(t.siteUrl, "https://blog.example.com");
    type(t.preset, "hugo");
    expect(input(t.postPath).value).toBe("content/posts/{slug}.md");
    save();
    expect(await screen.findByText(t.saved(2))).toBeTruthy();
    const hugo = SITE_PRESETS.find((p) => p.id === "hugo")!.profile;
    const names = Object.fromEntries(Object.entries(hugo.fields).map(([k, v]) => [k, v ?? ""]));
    expect(sent(fetchMock)).toEqual({
      ...hugo,
      fields: names,
      siteUrl: "https://blog.example.com",
      siteBranch: "main",
    });
    expect(router.refresh).toHaveBeenCalled();
  });

  it("shows each problem at its field, moves to the first one and saves nothing", async () => {
    answer(422, {
      message: "Nothing was saved. Correct the marked fields.",
      problems: [
        { field: "siteUrl", message: "Write the full address." },
        { field: "fields.title", message: "Write the name of this field." },
      ],
    });
    show();
    save();
    expect(await screen.findByText("Write the full address.")).toBeTruthy();
    expect(screen.getByText("Write the name of this field.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(input(t.siteUrl)));
    expect(input(t.title).getAttribute("aria-invalid")).toBe("true");
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("cannot be saved twice while it is working", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    show();
    save();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: t.saving }).disabled).toBe(true);
  });

  it("shows an address the server fixes and does not let it be typed over", () => {
    show({ fixedUrl: "https://fixed.example.com" });
    expect(input(t.siteUrl).value).toBe("https://fixed.example.com");
    expect(input(t.siteUrl).readOnly).toBe(true);
    expect(screen.getByText(t.siteUrlFixed)).toBeTruthy();
  });
});

describe("a site that is set up", () => {
  it("shows a summary, and sends back what it was given when nothing is changed", async () => {
    const fetchMock = answer(200, { posts: 0, readError: null });
    show({ profile: REGISTRY_SITE });
    expect(screen.getByText(REGISTRY_SITE.postPath)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t.change }));
    save();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent(fetchMock)).toMatchObject({
      sections: "registry",
      singleName: null,
      keepUnknown: false,
      description: { required: true, max: 160 },
      postPath: REGISTRY_SITE.postPath,
    });
  });

  it("names the posts that are still in work, with a link to each", async () => {
    answer(409, {
      message: "Finish them first.",
      posts: [{ id: "p1", title: "Winter plan" }],
      otherPosts: 2,
    });
    show({ profile: SINGLE_SITE });
    fireEvent.click(screen.getByRole("button", { name: t.change }));
    save();
    expect((await screen.findByRole("link", { name: "Winter plan" })).getAttribute("href")).toBe("/posts/p1");
    expect(screen.getByText(t.otherPosts(2))).toBeTruthy();
  });

  it("says when the setup is saved but GitHub could not be read", async () => {
    answer(200, { posts: null, readError: "GitHub did not answer." });
    show({ profile: SINGLE_SITE });
    fireEvent.click(screen.getByRole("button", { name: t.change }));
    save();
    expect(await screen.findByText(t.savedNotRead("GitHub did not answer."))).toBeTruthy();
  });
});
