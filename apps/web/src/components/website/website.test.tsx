// @vitest-environment jsdom
import { notFound, WEBSITE_MESSAGES } from "@studio/core/website/guard";
import { websiteOpenApi } from "@studio/core/website/openapi";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import type { ComponentProps } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import YourWebsiteError from "../../app/(studio)/api-and-mcp/website/error";
import YourWebsiteLoading from "../../app/(studio)/api-and-mcp/website/loading";
import { websiteReference } from "../../lib/website-reference";
import { categoriesAnswer, listAnswer, postAnswer, websiteText as t } from "../../lib/website-text";
import { OnlyApp } from "../tools/only-app";
import { WebsiteGuide } from "./guide";
import { WebsiteAccess, WebsiteForMembers, type KeyRow } from "./website-access";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
beforeAll(() => {
  // jsdom has no layout: the select menu asks for these.
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
});

let answer: { status: number; body: unknown };
let calls: { method: string; path: string; body: unknown }[];
beforeEach(() => {
  calls = [];
  answer = { status: 200, body: {} };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push({ method: init.method!, path, body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const APPS = [
  { slug: "shop", name: "Shop" },
  { slug: "notes", name: "Notes" },
];
const row = (over: Partial<KeyRow> = {}): KeyRow => ({
  id: "k1",
  name: "Shop website",
  appName: "Shop",
  lastFour: "7Qm2",
  lastUsed: "10 Jan 2027, 08:00",
  answered: 1412,
  refused: 3,
  refusedLastHour: 0,
  busy: false,
  perMinute: 120,
  ends: "25 Dec 2027",
  expired: false,
  ...over,
});
const element = (over: Partial<ComponentProps<typeof WebsiteAccess>> = {}) => (
  <ToastProvider>
    <WebsiteAccess
      rows={[]}
      paused={false}
      apps={APPS}
      timeZone="UTC"
      httpsNeeded={null}
      only={null}
      csrfToken="csrf"
      {...over}
    />
  </ToastProvider>
);
const show = (over: Parameters<typeof element>[0] = {}) => render(element(over));
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const heading = () => screen.getByRole("heading", { level: 2 });

describe("the state of website access", () => {
  it("without a key says what a key does and offers to make one", () => {
    show();
    expect(heading().textContent).toBe(t.emptyTitle);
    expect(screen.queryByRole("list", { name: t.keysLabel })).toBeNull();
    expect(screen.queryByRole("button", { name: t.pause })).toBeNull();
    expect(screen.getByRole("button", { name: t.create })).toBeTruthy();
  });

  it("lists each key with its use, and no number for one that was never used", () => {
    show({
      rows: [row(), row({ id: "k2", name: "Notes website", lastUsed: null, answered: 0, refused: 0 })],
    });
    expect(heading().textContent).toBe("2 websites have a key");
    const [first, second] = within(screen.getByRole("list", { name: t.keysLabel })).getAllByRole("listitem");
    expect(first!.textContent).toContain("Shop, key ends in 7Qm2");
    expect(first!.textContent).toContain("1,412 answered, 3 refused");
    expect(first!.textContent).toContain("120 a minute");
    expect(second!.textContent).toContain(t.never);
    expect(second!.textContent).toContain(t.noRequests);
    expect(second!.textContent).not.toMatch(/0 answered/);
  });

  it("names a key that is over its limit and what to do", () => {
    show({ rows: [row({ busy: true, refusedLastHour: 1840 })] });
    expect(heading().textContent).toBe(t.busyTitle);
    expect(screen.getByText(/Shop website is over its limit. 1,840 requests were refused/)).toBeTruthy();
    expect(screen.getByText(t.busyBody)).toBeTruthy();
  });

  it("does not count a key past its last day as a working one", () => {
    show({ rows: [row({ expired: true })] });
    expect(heading().textContent).toBe(t.statusTitle(0));
    expect(screen.getByText(t.ended)).toBeTruthy();
  });

  it("pauses after a question, and resumes at once", async () => {
    show({ rows: [row()] });
    await press(t.pause);
    expect(calls).toEqual([]);
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: t.pause }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(calls).toEqual([{ method: "PUT", path: "/api/website-keys/pause", body: { paused: true } }]);
    cleanup();
    show({ rows: [row()], paused: true });
    expect(heading().textContent).toBe(t.pausedTitle);
    await press(t.resume);
    await waitFor(() => expect(calls[1]?.body).toEqual({ paused: false }));
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("ends a key after a question; Escape keeps it", async () => {
    show({ rows: [row()] });
    await press(t.endLabel("Shop website"));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toEqual([]);
    await press(t.endLabel("Shop website"));
    await press(t.endKey);
    await waitFor(() =>
      expect(calls).toEqual([{ method: "DELETE", path: "/api/website-keys/k1", body: null }]),
    );
  });

  it("offers no key at an address without https, or without an app", () => {
    show({ httpsNeeded: "Set up https first, then make the key." });
    expect(screen.queryByRole("button", { name: t.create })).toBeNull();
    expect(screen.getByText("Set up https first, then make the key.")).toBeTruthy();
    cleanup();
    show({ apps: [] });
    expect(screen.queryByRole("button", { name: t.create })).toBeNull();
    expect(screen.getByRole("link", { name: t.toIntegrations }).getAttribute("href")).toBe(
      "/integrations#apps-heading",
    );
    expect(heading().textContent).toBe(t.siteFirstTitle);
    expect(screen.getByText(t.siteFirstBody)).toBeTruthy();
    cleanup();
    // Keys that exist stay in sight when the last blog was switched off.
    show({ apps: [], rows: [row()] });
    expect(heading().textContent).toBe(t.statusTitle(1));
    expect(screen.getByText(t.siteFirstBody)).toBeTruthy();
  });

  it("with one website chosen says that the pause is for all of them", async () => {
    show({ rows: [row()], only: "Shop" });
    expect(screen.queryByRole("button", { name: t.pause })).toBeNull();
    await press(t.pauseAll);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(t.pauseBody)).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: t.pauseAll }));
    await waitFor(() => expect(calls[0]?.body).toEqual({ paused: true }));
  });

  it("leads to Integrations when the Blog of the chosen website is off", () => {
    show({ apps: [], only: "Shop" });
    expect(heading().textContent).toBe(t.blogOffTitle("Shop"));
    expect(screen.getByText(t.blogOffBody)).toBeTruthy();
    expect(screen.queryByText(t.siteFirstBody)).toBeNull();
    expect(screen.queryByRole("button", { name: t.create })).toBeNull();
    expect(screen.getByRole("link", { name: t.toIntegrations })).toBeTruthy();
  });

  it("says in the guide where the key comes from", () => {
    render(
      <WebsiteGuide
        only={null}
        apps={[]}
        host="https://studio.test"
        limits={{ wrongKeys: 1, places: 1, pictures: 1 }}
        reference={websiteReference()}
      />,
    );
    expect(screen.getByText(t.keyBody)).toBeTruthy();
    expect(t.keyBody).toContain(`"${t.create}"`);
    expect(t.keyBody).toMatch(/shown once/);
  });
});

describe("making a key", () => {
  const MADE = { id: "k9", name: "Shop website", key: "ivz_web_example" };

  it("says what is missing next to the name and keeps what was typed", async () => {
    show();
    answer = { status: 400, body: { message: "Give the key a name.", field: "name" } };
    await press(t.create);
    await press(t.createSubmit);
    const name = screen.getByRole("textbox", { name: t.nameLabel });
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByText("Give the key a name.")).toBeTruthy();
    expect(document.activeElement).toBe(name);
  });

  it("is for the website that is chosen now, not for the one from before", async () => {
    const { rerender } = show();
    rerender(element({ apps: [APPS[1]!], only: "Notes" }));
    answer = { status: 201, body: MADE };
    await press(t.create);
    await userEvent.type(screen.getByRole("textbox", { name: t.nameLabel }), "Notes website");
    await press(t.createSubmit);
    await waitFor(() => expect(calls[0]?.body).toMatchObject({ app: "notes" }));
  });

  it("lasts 30 days, 90 days or until it is ended, and says when Home reminds of it", async () => {
    const user = userEvent.setup();
    show();
    answer = { status: 400, body: { message: "Give the key a name.", field: "name" } };
    await press(t.create);
    const menu = () => screen.getByRole("combobox", { name: t.daysLabel });
    const choose = async (name: RegExp | string) => {
      await user.click(menu());
      await user.click(screen.getByRole("option", { name }));
    };
    expect(menu().textContent).toMatch(/\(90 days\)$/);
    expect(screen.getByText(t.daysHelp(30))).toBeTruthy();
    await user.click(menu());
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      expect.stringMatching(/ \(30 days\)$/),
      expect.stringMatching(/ \(90 days\)$/),
      t.neverEnds,
    ]);
    await user.click(screen.getByRole("option", { name: /30 days/ }));
    expect(screen.getByText(t.daysHelp(7))).toBeTruthy();
    await press(t.createSubmit);
    await waitFor(() => expect(calls.at(-1)?.body).toMatchObject({ days: 30 }));
    await choose(t.neverEnds);
    expect(screen.getByText(t.daysHelpNever)).toBeTruthy();
    await press(t.createSubmit);
    await waitFor(() => expect(calls.at(-1)?.body).toMatchObject({ days: null }));
  });

  it("says in the list that a key never ends", () => {
    show({ rows: [row({ ends: null })] });
    expect(screen.getByText(t.neverEnds)).toBeTruthy();
  });

  it("shows a refusal that belongs to no field", async () => {
    show();
    answer = { status: 409, body: { message: "Set up https first." } };
    await press(t.create);
    await press(t.createSubmit);
    expect((await screen.findByRole("alert")).textContent).toBe("Set up https first.");
  });

  it("shows the key once, also when the list behind it changes, and copies it", async () => {
    const user = userEvent.setup();
    const { rerender } = show();
    answer = { status: 201, body: MADE };
    await user.click(screen.getByRole("button", { name: t.create }));
    await user.type(screen.getByRole("textbox", { name: t.nameLabel }), "Shop website");
    await user.click(screen.getByRole("button", { name: t.createSubmit }));
    const field = await screen.findByRole("textbox", { name: t.onceLabel });
    expect(calls[0]!.body).toEqual({ name: "Shop website", app: "shop", perMinute: 120, days: 90 });
    rerender(element({ rows: [row()] }));
    expect(screen.getByRole("textbox", { name: t.onceLabel })).toBe(field);
    expect((field as HTMLTextAreaElement).value).toBe(MADE.key);
    await user.click(screen.getByRole("button", { name: `Copy: ${t.onceLabel}` }));
    expect(await navigator.clipboard.readText()).toBe(MADE.key);
    await user.click(screen.getByRole("button", { name: t.onceDone }));
    expect(document.body.innerHTML).not.toContain(MADE.key);
    expect(document.activeElement).toBe(heading());
    await user.click(screen.getByRole("button", { name: t.create }));
    expect(screen.queryByRole("textbox", { name: t.onceLabel })).toBeNull();
    expect((screen.getByRole("textbox", { name: t.nameLabel }) as HTMLInputElement).value).toBe("");
  });
});

describe("the guide", () => {
  const LIMITS = { wrongKeys: 30, places: 20, pictures: 300 };
  const guide = (apps = APPS, only: (typeof APPS)[number] | null = null) =>
    render(
      <WebsiteGuide
        apps={apps}
        only={only}
        host="https://studio.example.com"
        limits={LIMITS}
        reference={websiteReference()}
      />,
    );
  const panel = (name: string) => within(screen.getByRole("group", { name }));
  const code = (name: string) => panel(name).getByRole("tabpanel").textContent!;
  const request = () => code("Request: All posts");

  it("writes the examples for the chosen app and never a key", async () => {
    guide();
    expect(request()).toContain("/api/content/v1/shop/posts");
    await userEvent.click(panel("Request: All posts").getByRole("tab", { name: "curl" }));
    expect(request()).toMatch(/^curl -H "Authorization: Bearer \$PRESSIZO_CONTENT_KEY"/);
    // One choice of language counts for every request.
    expect(code("Request: One post")).toMatch(/^curl .*\n.*\/shop\/posts\/sync-stock"$/);
    expect(document.body.innerHTML).not.toContain("ivz_web_");
  });

  it("is for the chosen website, without a second menu to choose one", () => {
    guide(APPS, APPS[1]);
    expect(request()).toContain("/api/content/v1/notes/posts");
    expect(document.body.textContent).not.toContain("/api/content/v1/shop/");
    expect(screen.getByText(t.guideIntroFor("Notes"))).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: t.appLabel })).toBeNull();
  });

  it("shows a menu of categories and the posts of one", async () => {
    guide();
    expect(code("Request: Categories")).toContain("/api/content/v1/shop/");
    expect(code("Request: Categories")).toContain("posts?category=${encodeURIComponent(known.name)}");
    await userEvent.click(panel("Request: Categories").getByRole("tab", { name: "curl" }));
    expect(code("Request: Categories")).toContain('--data-urlencode "category=Guides"');
    await userEvent.click(panel("Answer: Categories").getByRole("tab", { name: "429" }));
    expect(code("Answer: Categories")).toContain("rate_limited");
  });

  it("works before there is an app, and opens the settings for a service in front", async () => {
    guide([]);
    expect(request()).toContain("/api/content/v1/your-app/posts");
    await userEvent.click(screen.getByRole("button", { name: t.shield }));
    expect(within(screen.getByRole("dialog")).getAllByRole("listitem")).toHaveLength(t.shieldList.length);
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: t.shield }));
  });

  it("shows what an error looks like, in the words the API answers with", async () => {
    guide();
    const answer = panel("Answer: One post");
    await userEvent.click(answer.getByRole("tab", { name: "404" }));
    expect(JSON.parse(code("Answer: One post"))).toEqual(await notFound().json());
    await userEvent.click(answer.getByRole("tab", { name: "401" }));
    expect(JSON.parse(code("Answer: One post"))).toEqual({
      error: { code: "wrong_key", message: WEBSITE_MESSAGES.key },
    });
  });

  it("copies the code that is open, and selects it when the browser refuses", async () => {
    const user = userEvent.setup();
    guide();
    const copy = () => panel("Answer: All posts").getByRole("button", { name: /^Copy/ });
    await user.click(copy());
    expect(await navigator.clipboard.readText()).toBe(listAnswer("https://studio.example.com", "shop"));
    await user.click(panel("Answer: All posts").getByRole("tab", { name: "503" }));
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("no"));
    await user.click(copy());
    expect(getSelection()!.toString()).toContain("paused in this Studio");
  });

  it("leads to every part of the page", () => {
    guide();
    const links = within(screen.getByRole("navigation", { name: t.onThisPage })).getAllByRole("link");
    for (const link of links.slice(0, -1))
      expect(document.querySelector(link.getAttribute("href")!)?.textContent).toBe(link.textContent);
    expect(links.at(-1)!.getAttribute("href")).toBe("/api/content/v1/openapi.json");
  });

  it("names every described field, and its examples hold exactly those", () => {
    const { listed, text, query, slug, categories } = websiteReference();
    const names = (rows: { name: string }[]) => rows.map((r) => r.name);
    const host = "https://studio.example.com";
    const { posts } = JSON.parse(listAnswer(host, "shop")) as { posts: Record<string, object>[] };
    const { post } = JSON.parse(postAnswer(host, "shop")) as { post: object };
    const { ListedPost, Post } = websiteOpenApi(host).components.schemas as Record<
      string,
      { properties: object }
    >;
    expect(names(listed)).toEqual(Object.keys(ListedPost!.properties));
    expect(Object.keys(posts[0]!)).toEqual(names(listed));
    expect(Object.keys(posts[0]!.cover!)).toEqual(names(listed.find((f) => f.name === "cover")!.fields!));
    expect(Object.keys(post)).toEqual(Object.keys(Post!.properties));
    expect(names(text)).toEqual(["markdown", "html"]);
    const counted = (JSON.parse(categoriesAnswer()) as { categories: object[] }).categories;
    for (const one of counted) expect(Object.keys(one)).toEqual(names(categories));
    expect(query.map((q) => [q.name, q.type, q.rule])).toEqual([
      ["limit", "integer", "optional, 1 to 100, 20 without it"],
      ["cursor", "string", "optional"],
      ["category", "string", "optional"],
    ]);
    for (const row of [...listed, ...text, ...query, ...slug, ...categories])
      expect(row.about, row.name).not.toBe("");
  });
});

describe("other states of the page", () => {
  it("names the one website that is shown and leads back to all of them", () => {
    render(<OnlyApp text={t.onlyApp("Shop")} hidden={t.hiddenKeys(1)} href="/api-and-mcp/website" />);
    expect(screen.getByText(`${t.onlyApp("Shop")} ${t.hiddenKeys(1)}`)).toBeTruthy();
    expect(screen.getByRole("link", { name: t.showAllApps }).getAttribute("href")).toBe(
      "/api-and-mcp/website",
    );
    cleanup();
    render(<OnlyApp text={t.onlyApp("Shop")} hidden={null} href="/api-and-mcp/website" />);
    expect(screen.getByText(t.onlyApp("Shop"))).toBeTruthy();
  });
  it("tells a member who may not manage keys who can, and nothing else", () => {
    render(<WebsiteForMembers connected only={null} />);
    expect(heading().textContent).toBe(t.memberTitle(true));
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("says what is loading, and what to do when it failed", async () => {
    render(<YourWebsiteLoading />);
    expect(screen.getByRole("status").textContent).toContain("website keys");
    cleanup();
    const reset = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<YourWebsiteError error={new Error("x")} reset={reset} />);
    await userEvent.click(within(screen.getByRole("alert")).getByRole("button"));
    expect(reset).toHaveBeenCalled();
  });
});
