// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { rulesFor, type Problem } from "@studio/core/blog/checks";
import type { PostFields } from "@studio/core/blog/draft";
import type { PostSite } from "@studio/core/blog/sites";
import { viewOf } from "@studio/core/site/profile";
import { SINGLE_SITE } from "@studio/core/testing/site";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorText as t } from "../../lib/editor-text";
import { EditorWordsProvider } from "./editor-words";
import { PostEditor } from "./post-editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

type Props = ComponentProps<typeof PostEditor>;
const IN_STUDIO = { ...viewOf(SINGLE_SITE), inStudio: true };
const SHOP = { slug: "shop", name: "Shop", categories: ["News"], tags: ["stock", "orders"] };
const NOTES = { slug: "notes", name: "Notes", categories: ["Guides"], tags: ["stock"] };
const BARE = { slug: "bare", name: "Bare", categories: [], tags: [] };
const onNotes: PostSite = {
  app: "notes",
  slug: "stock-notes",
  category: "Guides",
  tags: ["stock"],
  date: "2027-01-03",
};

const fields: PostFields = {
  title: "Stock",
  slug: "stock",
  description: "How stock stays in step.",
  date: "2027-01-05",
  cover: "",
  coverAlt: "",
  seoTitle: "",
  canonicalUrl: "",
  focusKeyword: "",
  schemaMarkup: "",
  showContents: false,
  category: "News",
  tags: ["orders", "stock"],
  sites: [],
};
const props = {
  postId: "p",
  app: { slug: "shop", name: "Shop" },
  appChoices: [SHOP, NOTES, BARE].map(({ slug, name }) => ({ slug, name })),
  csrfToken: "t",
  canWrite: true,
  liveLocked: false,
  postStatus: "hidden",
  reviewNote: null,
  canPublish: true,
  canDelete: false,
  scheduledLabel: null,
  lastError: null,
  timeZone: "UTC",
  onGithub: false,
  site: IN_STUDIO,
  rules: rulesFor(SINGLE_SITE, null),
  branch: null,
  initial: { fields, body: "Text.", autosavedAt: null, hasDraft: false },
  images: [],
  websites: { list: [BARE, NOTES, SHOP], others: 0, canChoose: true },
} as unknown as Props;

let sent: { fields: PostFields; app?: string }[];
let answers: Problem[][];
beforeEach(() => {
  sent = [];
  answers = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (!path.endsWith("/draft")) return new Response(JSON.stringify({}));
    sent.push(JSON.parse(String(init.body)) as (typeof sent)[number]);
    return new Response(
      JSON.stringify({ autosavedAt: "2027-01-05T08:00:00.000Z", problems: answers.shift() ?? [] }),
    );
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Over = Omit<Partial<Props>, "initial"> & { sites?: PostSite[] };
const show = ({ sites = [], ...over }: Over = {}) =>
  render(
    <EditorWordsProvider inStudio={over.site === undefined}>
      <PostEditor {...props} {...over} initial={{ ...props.initial, fields: { ...fields, sites } }} />
    </EditorWordsProvider>,
  );
/** The main website has a panel of its own, and its link with the search settings; the others are rows. */
const row = (slug: string) =>
  within(screen.queryByTestId(`website-${slug}`) ?? screen.getByTestId("website"));
const mainLink = () => document.querySelector<HTMLInputElement>("#post-slug")!;
const box = (name: RegExp) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const value = (slug: string, label: string) =>
  row(slug).getByLabelText<HTMLInputElement | HTMLSelectElement>(label).value;
/** Leaving the page sends what was typed at once, so no test waits for the pause of an autosave. */
async function autosaved() {
  const before = sent.length;
  window.dispatchEvent(new Event("pagehide"));
  await waitFor(() => expect(sent.length).toBeGreaterThan(before));
  return sent.at(-1)!;
}

describe("the websites of a post kept in the Studio", () => {
  it("shows the settings of the main website, and the other names unticked", () => {
    show();
    expect(screen.queryByRole("checkbox", { name: /Shop/ })).toBeNull();
    expect(value("shop", t.categoryLabel)).toBe("News");
    expect(mainLink().value).toBe("stock");
    expect(screen.getByTestId("post-link").textContent).toBe("https://blog.example.com/posts/stock/");
    expect(value("shop", t.dateLabel)).toBe("2027-01-05");
    expect(box(/Notes/)).toMatchObject({ checked: false, disabled: false });
    expect(row("notes").queryByLabelText(t.categoryLabel)).toBeNull();
    // Not a second time elsewhere on the page.
    expect(screen.getAllByLabelText(t.slugLabel)).toEqual([mainLink()]);
    expect(screen.getAllByLabelText(t.dateLabel)).toHaveLength(1);
    expect(screen.getAllByLabelText(t.tagsLabel)).toHaveLength(1);
  });

  it("a ticked website shows its own categories and tags, and is stored", async () => {
    show();
    await userEvent.click(box(/Notes/));
    const options = row("notes").getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([t.categoryEmpty, "Guides"]);
    expect(value("notes", t.tagsLabel)).toBe("stock");
    await userEvent.selectOptions(row("notes").getByLabelText(t.categoryLabel), "Guides");
    fireEvent.change(row("notes").getByLabelText(t.slugLabel), { target: { value: "On-Notes" } });
    await userEvent.click(row("shop").getByRole("button", { name: "orders" }));
    const stored = (await autosaved()).fields;
    expect(stored).toMatchObject({ slug: "stock", category: "News", tags: ["stock"] });
    expect(stored.sites).toEqual([
      { app: "notes", slug: "on-notes", category: "Guides", tags: ["stock"], date: "2027-01-05" },
    ]);
  });

  it("unticking takes the post off, and ticking again brings back what it had", async () => {
    show({ sites: [onNotes] });
    await userEvent.click(box(/Notes/));
    expect((await autosaved()).fields.sites).toEqual([]);
    await userEvent.click(box(/Notes/));
    expect((await autosaved()).fields.sites).toEqual([onNotes]);
  });

  it("says when a website has no categories, and who can add them", async () => {
    show();
    await userEvent.click(box(/Bare/));
    expect(row("bare").getByText(t.categoryNoneAsk("Bare"))).toBeTruthy();
    expect(row("bare").getByLabelText<HTMLSelectElement>(t.categoryLabel).disabled).toBe(true);
    expect(row("bare").queryByRole("button", { name: t.categoryNew })).toBeNull();
  });

  it("adds a category beside the list and chooses it", async () => {
    show({ canAddCategories: true });
    const drafts = globalThis.fetch;
    const adds = vi.fn(async (_path: string, _init: RequestInit) => new Response());
    vi.stubGlobal("fetch", (path: string, init: RequestInit) =>
      path.endsWith("/terms") ? adds(path, init) : drafts(path, init),
    );
    const reply = (status: number, body: unknown) =>
      adds.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
    const main = row("shop");
    await userEvent.click(main.getByRole("button", { name: t.categoryNew }));
    const field = main.getByLabelText<HTMLInputElement>(t.categoryNewLabel);
    expect(document.activeElement).toBe(field);
    reply(409, { error: "taken", message: 'There is already a category "News".' });
    await userEvent.type(field, "news{Enter}");
    expect(await main.findByText('There is already a category "News".')).toBeTruthy();
    await userEvent.clear(field);
    reply(201, { term: { id: "t9", kind: "category", name: "Guides" } });
    await userEvent.type(field, "Guides{Enter}");
    await waitFor(() => expect(value("shop", t.categoryLabel)).toBe("Guides"));
    expect(adds).toHaveBeenLastCalledWith(
      "/api/apps/shop/terms",
      expect.objectContaining({ body: JSON.stringify({ kind: "category", name: "Guides" }) }),
    );
    expect(main.queryByLabelText(t.categoryNewLabel)).toBeNull();
    expect((await autosaved()).fields.category).toBe("Guides");
  });

  it("Escape closes the form for a new category and adds nothing", async () => {
    show({ canAddCategories: true });
    await userEvent.click(row("shop").getByRole("button", { name: t.categoryNew }));
    await userEvent.keyboard("Gu{Escape}");
    const button = row("shop").getByRole("button", { name: t.categoryNew });
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("with one website there is nothing else to publish on", () => {
    show({ websites: { list: [SHOP], others: 0, canChoose: true } });
    expect(screen.queryByTestId("websites")).toBeNull();
    expect(value("shop", t.categoryLabel)).toBe("News");
  });

  it("another main website clears a category it does not have, and the old one comes back with the old website", async () => {
    show();
    const choose = (slug: string) =>
      userEvent.selectOptions(screen.getByLabelText("Main website", { exact: false }), slug);
    await choose("notes");
    expect(value("notes", t.categoryLabel)).toBe("");
    await choose("shop");
    expect(value("shop", t.categoryLabel)).toBe("News");
  });

  it("a reader sees where the post is, and changes nothing", () => {
    show({
      sites: [onNotes],
      canWrite: false,
      websites: { list: [NOTES, SHOP], others: 2, canChoose: false },
    });
    expect(box(/Notes/)).toMatchObject({ checked: true, disabled: true });
    expect(row("notes").getByLabelText<HTMLInputElement>(t.slugLabel).readOnly).toBe(true);
    expect(row("notes").getByLabelText<HTMLSelectElement>(t.categoryLabel).disabled).toBe(true);
    expect(screen.getByTestId("websites-others").textContent).toBe(t.websitesOthers(2));
  });

  it("a website whose blog is off says so and is locked", () => {
    show({
      sites: [onNotes],
      websites: { list: [{ ...NOTES, blogOff: true }, SHOP], others: 0, canChoose: true },
    });
    expect(box(/Notes/).disabled).toBe(true);
    expect(row("notes").getByText(t.websiteBlogOff)).toBeTruthy();
    expect(row("notes").getByLabelText<HTMLInputElement>(t.slugLabel).readOnly).toBe(true);
    expect(mainLink().readOnly).toBe(false);
  });

  it("another main website that is ticked changes places with the old one", async () => {
    show({ sites: [onNotes] });
    await userEvent.selectOptions(screen.getByLabelText("Main website", { exact: false }), "notes");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ app: "notes", fields: { slug: "stock-notes", category: "Guides" } });
    expect(sent[0]!.fields.sites).toEqual([
      { app: "shop", slug: "stock", category: "News", tags: ["orders", "stock"], date: "2027-01-05" },
    ]);
    expect(value("notes", t.tagsLabel)).toBe("stock");
    expect(value("shop", t.tagsLabel)).toBe("orders, stock");
  });

  it("a new title moves the addresses that follow it", async () => {
    show({ sites: [{ ...onNotes, slug: "stock" }] });
    fireEvent.change(screen.getByLabelText(t.titleLabel), { target: { value: "Stock levels" } });
    expect(mainLink().value).toBe("stock-levels");
    expect(value("notes", t.slugLabel)).toBe("stock-levels");
  });

  it("a taken address is named at its website, and the free one goes there", async () => {
    const taken: Problem = {
      code: "slug_taken",
      field: "slug",
      app: "notes",
      message: "Taken on Notes.",
      suggestion: "stock-notes-2",
    };
    answers = [[taken]];
    show({ sites: [onNotes], onGithub: true });
    fireEvent.change(screen.getByLabelText(t.titleLabel), { target: { value: "Stock levels" } });
    await autosaved();
    await userEvent.click(await screen.findByRole("button", { name: "Save post" }));
    expect(row("notes").getByText(taken.message)).toBeTruthy();
    await userEvent.click(await screen.findByRole("button", { name: t.useSlug("stock-notes-2") }));
    expect(value("notes", t.slugLabel)).toBe("stock-notes-2");
    expect(mainLink().value).toBe("stock");
  });
});

describe("a post kept on GitHub", () => {
  const onGithub = { site: viewOf(SINGLE_SITE), rules: rulesFor(SINGLE_SITE, null), onGithub: true };

  it("has no websites to tick, and its address and date where they were", () => {
    show(onGithub);
    expect(screen.queryByTestId("websites")).toBeNull();
    expect(document.getElementById("post-slug")).not.toBeNull();
    expect(document.getElementById("post-date")).not.toBeNull();
  });

  it("can only be taken off a website it is still on, and put back", async () => {
    show({ ...onGithub, sites: [onNotes] });
    expect(screen.queryByRole("checkbox", { name: /Bare/ })).toBeNull();
    await userEvent.click(box(/Notes/));
    expect((await autosaved()).fields.sites).toEqual([]);
    await userEvent.click(box(/Notes/));
    expect((await autosaved()).fields.sites).toEqual([onNotes]);
  });
});
