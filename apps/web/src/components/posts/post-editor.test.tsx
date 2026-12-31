// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { rulesFor } from "@studio/core/blog/checks";
import { viewOf } from "@studio/core/site/profile";
import { SINGLE_SITE } from "@studio/core/testing/site";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorText as t } from "../../lib/editor-text";
import { PostEditor } from "./post-editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

type Props = ComponentProps<typeof PostEditor>;
const props = {
  postId: "p",
  app: { slug: "shop", name: "Shop" },
  appChoices: [],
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
  site: viewOf(SINGLE_SITE),
  rules: rulesFor({ ...SINGLE_SITE, description: { required: true, max: 160 } }, null),
  branch: "main",
  initial: {
    fields: {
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
      tags: [],
      category: "",
      sites: [],
    },
    body: "Some ~~old~~ text",
    autosavedAt: null,
    hasDraft: false,
  },
  images: [],
} as unknown as Props;

let saveAnswer: { status: number; body: unknown };
beforeEach(() => {
  saveAnswer = { status: 200, body: { commitSha: "abc" } };
  vi.stubGlobal("fetch", async (path: string) =>
    path.endsWith("/draft")
      ? new Response(JSON.stringify({ autosavedAt: "2027-01-05T08:00:00.000Z" }))
      : path.endsWith("/visibility")
        ? new Response(JSON.stringify({ message: "Published." }))
        : new Response(JSON.stringify(saveAnswer.body), { status: saveAnswer.status }),
  );
});
afterEach(cleanup);

const show = (over: Partial<Props> = {}) => render(<PostEditor {...props} {...over} />);
const footer = () => screen.getByTestId("autosave-status").textContent;
const note = () => screen.queryByTestId("save-note")?.textContent;
const save = () => userEvent.click(screen.getByRole("button", { name: t.save }));

describe("the editor says one thing about what is saved", () => {
  it("a new post has nothing saved, one that is on GitHub does", () => {
    show();
    expect(footer()).toBe(t.neverSaved);
    cleanup();
    show({ onGithub: true });
    expect(footer()).toBe(t.onGithub);
  });

  it("after a save it names GitHub and the time, once", async () => {
    show();
    await save();
    await waitFor(() => expect(footer()).toMatch(/^Saved to GitHub \d/));
    expect(note()).toBeUndefined();
  });

  it("after a save that changed nothing it says so", async () => {
    saveAnswer = { status: 200, body: { commitSha: null, unchanged: true } };
    show({ onGithub: true });
    await save();
    await waitFor(() => expect(footer()).toBe(t.savedUnchanged));
  });

  it("typing after a save takes the old message away", async () => {
    show();
    await save();
    await waitFor(() => expect(footer()).toMatch(/^Saved to GitHub/));
    fireEvent.change(screen.getByLabelText(t.titleLabel), { target: { value: "Stock levels" } });
    expect(footer()).toBe(t.unsaved);
  });

  it("a refused save shows the reason and does not claim that anything was saved", async () => {
    saveAnswer = { status: 502, body: { message: "GitHub did not answer." } };
    show();
    await save();
    await waitFor(() => expect(note()).toBe("GitHub did not answer."));
    expect(footer()).toBe(t.neverSaved);
  });

  it("making the post visible commits it, so the text is on GitHub then too", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: t.visMake }));
    await waitFor(() => expect(footer()).toMatch(/^Saved to GitHub \d/));
  });
});

describe("leaving with typing that is not stored yet", () => {
  let sent: { keepalive: boolean; title: string }[];
  let answer: () => Response;
  beforeEach(() => {
    sent = [];
    answer = () => new Response(JSON.stringify({ autosavedAt: "2027-01-05T08:00:00.000Z" }));
    vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
      sent.push({ keepalive: init.keepalive === true, title: JSON.parse(init.body as string).fields.title });
      return answer();
    });
  });
  afterEach(() => vi.useRealTimers());

  const type = (text: string) => {
    const view = show({ initial: { ...props.initial, body: `~~old~~ ${text}` } });
    fireEvent.change(screen.getByLabelText(t.titleLabel), { target: { value: "Stock levels" } });
    return view;
  };
  /** Whether the browser asks before the page closes. */
  const close = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const hide = () => window.dispatchEvent(new Event("pagehide"));

  it("a short post leaves without a question, in a request that outlives the page", async () => {
    type("Short text");
    expect(close()).toBe(false);
    hide();
    await waitFor(() => expect(sent).toEqual([{ keepalive: true, title: "Stock levels" }]));
  });

  // A browser refuses a request with keepalive above 64 KB.
  it.each([
    ["characters", "x".repeat(90_000)],
    ["bytes, not characters", "আ".repeat(25_000)],
  ])("a long post is stored while the browser asks: %s", async (_name, text) => {
    type(text);
    expect(close()).toBe(true);
    await waitFor(() => expect(footer()).toMatch(/^Draft saved/));
    expect(close()).toBe(false);
    hide();
    expect(sent).toEqual([{ keepalive: false, title: "Stock levels" }]);
  });

  it("a link inside the Studio stores it too, once", async () => {
    type("Short text").unmount();
    await waitFor(() => expect(sent).toEqual([{ keepalive: false, title: "Stock levels" }]));
  });

  it("does not try again after that when the post is gone", async () => {
    vi.useFakeTimers();
    answer = () => new Response(JSON.stringify({ message: "That was not found." }), { status: 404 });
    type("Short text").unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
  });

  it("sends nothing when nothing was typed", async () => {
    show().unmount();
    await Promise.resolve();
    expect(sent).toEqual([]);
  });
});

describe("publishing from the settings", () => {
  const button = (name: string) => screen.queryByRole("button", { name });

  it("a draft can be published and has no link to the site", () => {
    show({ canPublish: true });
    expect(button(t.visMake)).not.toBeNull();
    expect(button(t.visHide)).toBeNull();
    expect(screen.queryByTestId("view-post")).toBeNull();
  });

  it("a draft names its file on GitHub only once there is one", () => {
    show();
    expect(screen.getByTestId("visibility-state").textContent).toBe(t.visUnsaved);
    cleanup();
    show({ onGithub: true });
    expect(screen.getByTestId("visibility-state").textContent).toBe(t.visHidden);
  });

  it("a published post can go back to a draft and links to the site in a new tab", () => {
    show({ canPublish: true, postStatus: "visible", viewUrl: "https://blog.example.com/app/blog/stock/" });
    expect(button(t.visMake)).toBeNull();
    expect(button(t.visHide)).not.toBeNull();
    const link = screen.getByRole("link", { name: "View post (opens in a new tab)" });
    expect(link.getAttribute("href")).toBe("https://blog.example.com/app/blog/stock/");
    expect(link.getAttribute("target")).toBe("_blank");
  });
});

describe("the title", () => {
  it("never takes a line break", () => {
    show();
    const title = screen.getByLabelText<HTMLTextAreaElement>(t.titleLabel);
    fireEvent.change(title, { target: { value: "Stock\nlevels" } });
    expect(title.value).toBe("Stock levels");
  });
});

describe("the editor names the branch it saves to", () => {
  it("on the site's branch: the branch, and that the post goes live with the next deploy", () => {
    show({ postStatus: "visible" });
    expect(screen.getByTestId("save-branch").textContent).toBe(t.branch("main"));
    expect(screen.getByTestId("visibility").textContent).toContain(
      "It goes live on blog.example.com after the next site deploy.",
    );
  });

  it("on another branch: that posts do not reach the site, and no promise that they go live", () => {
    show({ postStatus: "scheduled", scheduledLabel: "12 Jan 2027, 09:00", branch: "QA-branch" });
    const branch = screen.getByTestId("save-branch").textContent;
    expect(branch).toContain("QA-branch");
    expect(branch).toContain("does not go live on blog.example.com");
    expect(document.body.textContent).not.toContain("It goes live on");
  });

  it("without a connected repository there is no branch to name", () => {
    show({ branch: null });
    expect(screen.queryByTestId("save-branch")).toBeNull();
  });
});

describe("the editor names what is missing only after a try to save", () => {
  const empty = {
    ...props.initial,
    fields: { ...props.initial.fields, title: "", slug: "", description: "" },
  };
  const titleEmpty = "The title is empty. Write a title.";
  const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("opening an empty post and leaving its fields shows no warning", async () => {
    show({ initial: empty });
    await userEvent.click(screen.getByLabelText(t.titleLabel));
    await userEvent.tab();
    await userEvent.click(screen.getByLabelText(t.descriptionLabel));
    await userEvent.tab();
    expect(screen.queryByText(titleEmpty)).toBeNull();
    expect(screen.queryByTestId("problems")).toBeNull();
    expect(screen.queryByTestId("problems-none")).toBeNull();
    expect(document.getElementById("save-blocked")).toBeNull();
    expect(screen.queryByText(t.visBlocked)).toBeNull();
    expect(screen.getByRole("button", { name: t.save }).getAttribute("aria-disabled")).toBeNull();
  });

  it.each([t.save, t.reviewSend, t.visMake])("%s shows every warning and sends nothing", async (name) => {
    const sent = vi.fn();
    vi.stubGlobal("fetch", sent);
    show({ initial: empty });
    await press(name);
    expect(screen.getByTestId("problems").textContent).toContain(titleEmpty);
    expect(document.getElementById("post-title-error")?.textContent).toBe(titleEmpty);
    expect(document.getElementById("post-description-error")).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText(t.titleLabel));
    expect(sent).not.toHaveBeenCalled();
  });

  it("a warning goes away once its field is filled in", async () => {
    show({ initial: empty });
    await save();
    fireEvent.change(screen.getByLabelText(t.titleLabel), { target: { value: "Stock levels" } });
    expect(screen.queryByText(titleEmpty)).toBeNull();
    expect(document.getElementById("post-description-error")).not.toBeNull();
  });

  it("from Preview, Save with no title goes back to the title", async () => {
    show({ initial: { ...props.initial, fields: { ...props.initial.fields, title: "" } } });
    await userEvent.click(screen.getByRole("button", { name: t.preview }));
    await save();
    expect(screen.getByRole("button", { name: t.write }).getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement?.id).toBe("post-title");
  });
});

describe("a post kept in the Studio", () => {
  const kept = { ...props.site!, inStudio: true as const };
  const websites = {
    list: [
      { slug: "shop", name: "Shop", categories: ["News"], tags: [] },
      { slug: "blog", name: "Blog", categories: ["Guides"], tags: [] },
    ],
    others: 0,
    canChoose: true,
  };

  it("has its category and date with the website, and its link with the search settings", () => {
    show({ site: kept, websites });
    expect(screen.getByTestId("website").querySelectorAll("#post-category, #post-date")).toHaveLength(2);
    expect(screen.getByTestId("seo").querySelector("#post-slug")).not.toBeNull();
    expect(document.querySelectorAll("#post-slug, #post-date")).toHaveLength(2);
  });

  it("Change link opens the snippet, also from Preview", async () => {
    show({ site: kept, websites });
    const link = document.getElementById("post-slug")!;
    expect(link.closest("details")!.open).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: t.preview }));
    await userEvent.click(screen.getByRole("button", { name: t.linkChange }));
    expect(link.closest("details")!.open).toBe(true);
    expect(document.activeElement).toBe(link);
    expect(screen.getByRole("button", { name: t.write }).getAttribute("aria-pressed")).toBe("true");
  });

  it("Save opens the tab of a wrong canonical address", async () => {
    show({
      site: kept,
      websites,
      initial: { ...props.initial, fields: { ...props.initial.fields, canonicalUrl: "nowhere" } },
    });
    await save();
    expect(screen.getByRole("tab", { name: t.seoTabs.advanced }).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.id).toBe("post-canonical");
  });

  it("Save opens the tab of schema markup that is broken", async () => {
    show({
      site: kept,
      websites,
      initial: { ...props.initial, fields: { ...props.initial.fields, schemaMarkup: "{" } },
    });
    await save();
    expect(screen.getByRole("tab", { name: t.seoTabs.advanced }).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.id).toBe("post-schema");
  });

  it("Save goes to the first website whose address is missing", async () => {
    const sites = [{ app: "blog", slug: "", category: "", tags: [], date: "2027-01-05" }];
    show({
      site: kept,
      websites,
      initial: { ...props.initial, fields: { ...props.initial.fields, sites } },
    });
    await save();
    expect(document.activeElement?.id).toBe("post-slug-blog");
  });
});

describe("a minor edit of a published post", () => {
  let sent: unknown[];
  beforeEach(() => {
    sent = [];
    const answers = fetch;
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      if (path.endsWith("/save")) sent.push(JSON.parse(init.body as string));
      return answers(path, init);
    });
  });
  const option = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: t.minorEdit });

  it("is said for one save and off again for the next", async () => {
    show({ postStatus: "visible", onGithub: true });
    expect(option()!.checked).toBe(false);
    await userEvent.click(option()!);
    await save();
    await waitFor(() => expect(option()!.checked).toBe(false));
    await save();
    await waitFor(() => expect(sent).toEqual([{ minorEdit: true }, {}]));
  });

  it("stays chosen when the save is refused, so trying again does the same", async () => {
    saveAnswer = { status: 502, body: { message: "GitHub did not answer." } };
    show({ postStatus: "visible", onGithub: true });
    await userEvent.click(option()!);
    await save();
    await waitFor(() => expect(note()).toBe("GitHub did not answer."));
    expect(option()!.checked).toBe(true);
  });

  it("is not offered for a draft, nor to who may not change a published post", () => {
    show();
    expect(option()).toBeNull();
    cleanup();
    show({ postStatus: "visible", liveLocked: true });
    expect(option()).toBeNull();
  });
});

describe("the preview", () => {
  const body = "Intro\n\n## One\n\n## Two";

  it("has a table of contents once it is ticked", async () => {
    show({ initial: { ...props.initial, body } });
    const links = () => screen.getByTestId("preview").querySelectorAll("nav a");
    expect(links()).toHaveLength(0);
    await userEvent.click(screen.getByLabelText(t.contentsLabel));
    expect([...links()].map((a) => a.getAttribute("href"))).toEqual(["#one", "#two"]);
    expect(footer()).toBe(t.unsaved);
  });

  it("leaves the description out: it is for lists and search results", () => {
    show({ initial: { ...props.initial, body } });
    expect(screen.getByTestId("preview").textContent).not.toContain(props.initial.fields.description);
  });
});
