// @vitest-environment jsdom
import type { AiUse } from "@studio/core/ai/catalogue";
import type { AnswerLine, ChangeView } from "@studio/core/assistant/types";
import { TooltipProvider } from "@studio/ui";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assistantText as t, suggestionsFor } from "../../lib/assistant-text";
import { onHandIn } from "../../lib/hand-in";
import { AssistantField, AssistantPlace, AssistantProvider } from "./assistant";
import { kindsOf } from "./change-card";
import { mentionAt } from "./composer";
import { Markdown } from "./markdown";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => "/posts",
  useSearchParams: () => new URLSearchParams(),
}));

const change = (id: string, over: Partial<ChangeView> = {}): ChangeView => ({
  id,
  status: "waiting",
  message: null,
  title: "Save an idea",
  item: null,
  link: null,
  fields: [{ label: "Text", before: null, after: `Idea ${id}` }],
  public: false,
  destructive: false,
  ...over,
});

type Call = { path: string; method: string; body: Record<string, unknown> | null; name?: string };
type Open = { say: (...lines: AnswerLine[]) => Promise<void>; signal: AbortSignal };
let calls: Call[];
let open: Open[];
let answers: Record<string, () => Response>;

beforeEach(() => {
  [calls, open, answers] = [[], [], {}];
  refresh.mockClear();
  sessionStorage.clear();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = url.replace("/api/assistant/", "").replace(/\?.*/, "");
    calls.push({
      path,
      method: init.method ?? "GET",
      body: typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      ...(init.body instanceof File ? { name: init.body.name } : {}),
    });
    const answer = answers[path];
    if (answer) return answer();
    if (path !== "messages") return Response.json({ message: "No." }, { status: 404 });
    const encoder = new TextEncoder();
    let to!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (to = c) });
    init.signal!.addEventListener("abort", () => to.error(new DOMException("stopped", "AbortError")));
    open.push({
      signal: init.signal!,
      say: (...lines) =>
        act(async () => {
          for (const line of lines) to.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
          await new Promise((r) => setTimeout(r, 5));
        }),
    });
    return new Response(body);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const USE: AiUse = {
  connected: ["openai"],
  provider: "openai",
  model: "a-model",
  team: false,
  mayConnect: true,
};
const NOBODY: AiUse = { connected: [], provider: null, model: null, team: false, mayConnect: false };
function show(use: AiUse | null = USE, canUpload = true) {
  return render(
    <TooltipProvider>
      <AssistantProvider
        use={use}
        csrfToken="t"
        timeZone="UTC"
        visibleHrefs={["/posts"]}
        canUpload={canUpload}
      >
        <div>
          <main id="main" />
          <AssistantField />
        </div>
        <AssistantPlace />
      </AssistantProvider>
    </TooltipProvider>,
  );
}
const user = userEvent.setup({ applyAccept: false });
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Message");
async function begin() {
  await user.click(screen.getByRole("button", { name: "Open the assistant" }));
}
const CHAT = { chat: { id: "c1", title: "Hello" } };

describe("the assistant's panel", () => {
  it("is not there for somebody without the permission", () => {
    show(null);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stores the open page first, then sends the message with the page and the model", async () => {
    const order: string[] = [];
    const off = onHandIn(async () => {
      order.push(`stored after ${calls.length} calls`);
    });
    show();
    await begin();
    await user.type(field(), "Hello{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    off();
    expect(order).toEqual(["stored after 0 calls"]);
    expect(calls[0]!.body).toMatchObject({
      text: "Hello",
      mentions: [],
      provider: "openai",
      model: "a-model",
    });
    await open[0]!.say(CHAT, { text: "Good " }, { text: "morning" }, { done: "write" });
    expect(screen.getByTestId("assistant-answer").textContent).toContain("Good morning");
  });

  it("sends a message written meanwhile when the answer is finished", async () => {
    show();
    await begin();
    await user.type(field(), "Hello{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    await user.type(field(), "And more{Enter}");
    expect(screen.getByText("And more")).toBeTruthy();
    expect(open).toHaveLength(1);
    await open[0]!.say(CHAT, { text: "Hi" }, { done: "write" });
    await waitFor(() => expect(open).toHaveLength(2));
    expect(calls.at(-1)!.body).toMatchObject({ chat: "c1", text: "And more" });
  });

  it("stops the answer and keeps what was written", async () => {
    show();
    await begin();
    await user.type(field(), "Hello{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    await open[0]!.say(CHAT, { text: "Half an ans" });
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(open[0]!.signal.aborted).toBe(true);
    await screen.findByText("Stopped here.");
    expect(screen.getByRole("button", { name: "Go on" })).toBeTruthy();
    expect(document.activeElement).toBe(field());
  });

  it("gives a message back to the field when the Studio does not take it", async () => {
    answers.messages = () => Response.json({ error: "rate", message: "Wait a moment." }, { status: 429 });
    show();
    await begin();
    await user.type(field(), "Hello{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("Wait a moment.");
    expect(field().value).toBe("Hello");
    expect(screen.queryByTestId("assistant-answer")).toBeNull();
  });

  it("changes nothing before Apply, then tells the assistant", async () => {
    answers.changes = () =>
      Response.json({ changes: [change("a", { status: "done", link: "/plan" })], next: "go_on" });
    show();
    await begin();
    await user.type(field(), "An idea{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    await open[0]!.say(CHAT, { changes: [change("a", { public: true })] }, { done: "decide" });
    expect(screen.getByText("The public can see the result.")).toBeTruthy();
    expect(calls.some((c) => c.path === "changes")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(open).toHaveLength(2));
    expect(calls.find((c) => c.path === "changes")!.body).toEqual({
      chat: "c1",
      ids: ["a"],
      decision: "apply",
    });
    expect(calls.at(-1)!.body).not.toHaveProperty("text");
    expect(refresh).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/plan");
  });

  it("asks the server how it stands when the decision got no answer", async () => {
    answers.changes = () => Response.error();
    answers["chats/c1"] = () =>
      Response.json({
        id: "c1",
        title: "Hello",
        busy: false,
        next: "decide",
        entries: [{ kind: "changes", changes: [change("a")] }],
      });
    show();
    await begin();
    await user.type(field(), "An idea{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    await open[0]!.say(CHAT, { changes: [change("a")] }, { done: "decide" });
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();
  });
});

describe("files in a message", () => {
  const picture = (name = "van.png") => new File(["x"], name, { type: "image/png" });
  const uploads = () => calls.filter((c) => c.path === "/api/media" && c.method === "POST");
  const media = (kind = "image") =>
    Response.json({ media: { id: "m1", kind, fileName: "van.png" }, created: true }, { status: 201 });
  const paste = (files: File[], text = "") =>
    act(async () => {
      fireEvent.paste(field(), { clipboardData: { files, getData: () => text } });
    });
  const choose = (...files: File[]) =>
    user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, files);

  it("sends a pasted picture, even without words, and shows it in the chat", async () => {
    answers["/api/media"] = () => media();
    show();
    await begin();
    await paste([picture()]);
    await screen.findByRole("button", { name: "Remove van.png" });
    expect(uploads()).toMatchObject([{ name: "van.png" }]);
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(open).toHaveLength(1));
    expect(calls.at(-1)!.body).toMatchObject({ files: [{ id: "m1" }] });
    expect(calls.at(-1)!.body).not.toHaveProperty("text");
    expect(screen.queryByRole("button", { name: "Remove van.png" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open van.png" }).getAttribute("href")).toBe(
      "/api/media/m1/file",
    );
  });

  it("leaves pasted words alone when a program adds a picture of them", async () => {
    show();
    await begin();
    await paste([picture("image.png")], "Two cells of a table");
    expect(uploads()).toEqual([]);
  });

  it("reads a text file here and sends its words with the message", async () => {
    show();
    await begin();
    await choose(new File(["The van is new."], "notes.md", { type: "" }));
    await screen.findByRole("button", { name: "Remove notes.md" });
    await user.type(field(), "Use this{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    expect(calls.at(-1)!.body).toMatchObject({
      text: "Use this",
      files: [{ name: "notes.md", text: "The van is new." }],
    });
    expect(uploads()).toEqual([]);
  });

  it("takes an upload out of Files again when it is removed before sending", async () => {
    answers["/api/media"] = () => media();
    show();
    await begin();
    await choose(picture());
    await user.click(await screen.findByRole("button", { name: "Remove van.png" }));
    expect(calls.at(-1)).toMatchObject({ path: "/api/media/m1", method: "DELETE" });
    expect(screen.queryByText("van.png")).toBeNull();
  });

  it("says why a file is not taken", async () => {
    answers["/api/media"] = () => Response.json({ message: "This image is too large." }, { status: 422 });
    show();
    await begin();
    await choose(new File(["x"], "offer.pdf", { type: "application/pdf" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^offer.pdf cannot be attached/);
    await choose(picture());
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("van.png: This image is too large."),
    );
  });

  it("does not offer images to a role that adds nothing to Files", async () => {
    show(USE, false);
    await begin();
    await user.click(screen.getByRole("button", { name: "Add to the message" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Add a text file",
      "Mention a post, a doc or a task",
    ]);
    await user.keyboard("{Escape}");
    await choose(picture());
    expect((await screen.findByRole("alert")).textContent).toContain("Your role does not add images");
    expect(uploads()).toEqual([]);
  });
});

describe("the closed field", () => {
  it("sends from the foot of the page and opens the panel", async () => {
    show();
    await user.type(field(), "Hello{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    expect(screen.getByRole("complementary", { name: "Assistant" })).toBeTruthy();
    expect(calls[0]!.body).toMatchObject({ text: "Hello" });
  });

  it("copies an answer with an icon button that says what it does", async () => {
    show();
    await user.type(field(), "Hello{Enter}");
    await waitFor(() => expect(open).toHaveLength(1));
    await open[0]!.say(CHAT, { text: "Good morning" }, { done: "write" });
    const copy = screen.getByRole("button", { name: "Copy answer" });
    expect(copy.textContent).toBe("");
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe("Good morning");
    expect(screen.getByText("Copied")).toBeTruthy();
  });
});

describe("the parts of the assistant", () => {
  it("shows Markdown without pictures and without unsafe addresses", () => {
    const html = renderToStaticMarkup(
      <Markdown
        text={
          "**Two** posts:\n\n- [Winter](/posts/1)\n- [Site](https://example.com)\n\n![x](https://example.com/a.png) [no](javascript:alert) <img src=x>"
        }
      />,
    );
    expect(html).toContain("<strong");
    expect(html).toContain('href="/posts/1"');
    expect(html).toMatch(/href="https:\/\/example\.com\/" target="_blank" rel="noreferrer nofollow"/);
    expect(html).not.toMatch(/<img|javascript:/);
    expect(html).toContain("&lt;img src=x&gt;");
  });

  it("finds the words after an @, but not in an address", () => {
    expect(mentionAt("Look at @Wint", 13)).toEqual({ from: 8, search: "Wint" });
    expect(mentionAt("me@example.com", 14)).toBeNull();
    expect(mentionAt("@", 1)).toEqual({ from: 0, search: "" });
  });

  it("counts the kinds of change in their order", () => {
    expect(kindsOf([change("a"), change("b", { title: "Move" }), change("c")])).toEqual([
      { title: "Save an idea", count: 2 },
      { title: "Move", count: 1 },
    ]);
  });

  it("offers what fits the page, and only pages the person sees", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(suggestionsFor(`/posts/${id}`, []).some((s) => /SEO/.test(s.label))).toBe(true);
    expect(suggestionsFor(`/docs/${id}`, []).some((s) => /this doc/.test(s.label))).toBe(true);
    expect(suggestionsFor("/", ["/posts"]).map((s) => s.label)).toEqual([
      "What needs my attention?",
      "Write a blog post about...",
    ]);
  });
});

describe("whose AI provider it is", () => {
  it("asks an Owner when nothing is connected and the role connects nothing", async () => {
    const openPanel = () => user.click(document.querySelector("[data-assistant-open]")!);
    show(NOBODY);
    await openPanel();
    expect(screen.getByText(t.askBody)).toBeTruthy();
    expect(screen.queryByRole("link", { name: t.noKeyAction })).toBeNull();
    cleanup();
    sessionStorage.clear();
    show({ ...NOBODY, mayConnect: true });
    await openPanel();
    expect(screen.getByRole("link", { name: t.noKeyAction }).getAttribute("href")).toBe("/settings#ai");
  });

  it("names the model of the team and offers no other", async () => {
    show({ ...USE, team: true, mayConnect: false });
    await begin();
    expect(screen.getByTestId("team-model").textContent).toContain("a-model");
    expect(screen.queryByRole("button", { name: /^Model: / })).toBeNull();
  });
});
