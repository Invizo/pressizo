// @vitest-environment jsdom
import type { AiUse } from "@studio/core/ai/catalogue";
import type { AnswerLine, ChangeView } from "@studio/core/assistant/types";
import { TooltipProvider } from "@studio/ui";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { suggestionsFor } from "../../lib/assistant-text";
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

type Call = { path: string; method: string; body: Record<string, unknown> | null };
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
      body: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null,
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

const USE: AiUse = { connected: ["openai"], provider: "openai", model: "a-model" };
function show(use: AiUse | null = USE) {
  return render(
    <TooltipProvider>
      <AssistantProvider use={use} csrfToken="t" timeZone="UTC" visibleHrefs={["/posts"]}>
        <div>
          <main id="main" />
          <AssistantField />
        </div>
        <AssistantPlace />
      </AssistantProvider>
    </TooltipProvider>,
  );
}
const user = userEvent.setup();
const field = () => screen.getByLabelText<HTMLTextAreaElement>("Message");
async function begin() {
  await user.click(screen.getByRole("button", { name: "Ask the assistant" }));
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
    expect(suggestionsFor("/", ["/posts"]).map((s) => s.label)).toEqual([
      "What needs my attention?",
      "Write a blog post about...",
    ]);
  });
});
