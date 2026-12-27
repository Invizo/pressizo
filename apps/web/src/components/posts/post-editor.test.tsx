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
      tags: [],
      category: "",
      sites: [],
    },
    body: "| a |\n|---|\n| 1 |",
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
        ? new Response(JSON.stringify({ message: "Made visible." }))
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

  it("after a save both places name GitHub and the same time", async () => {
    show();
    await save();
    await waitFor(() => expect(note()).toMatch(/^Saved to GitHub \d/));
    expect(footer()).toBe(note());
  });

  it("after a save that changed nothing both places say so", async () => {
    saveAnswer = { status: 200, body: { commitSha: null, unchanged: true } };
    show({ onGithub: true });
    await save();
    await waitFor(() => expect(note()).toBe(t.savedUnchanged));
    expect(footer()).toBe(t.savedUnchanged);
  });

  it("typing after a save takes the old message away in both places", async () => {
    show();
    await save();
    await waitFor(() => expect(note()).toBeTruthy());
    fireEvent.change(screen.getByLabelText(t.titleLabel), { target: { value: "Stock levels" } });
    expect(footer()).toBe(t.unsaved);
    expect(note()).toBeUndefined();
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
});
