// @vitest-environment jsdom
import type { AiUse } from "@studio/core/ai/catalogue";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiAssist, type AiField } from "./ai-assist";
import { applySuggestion } from "./chat-model";
import { AiConnectionPanel } from "./connection-panel";
import { TeamAiCard } from "./team-ai-card";
import { useAiChoice } from "./use-ai-choice";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));
vi.mock("@studio/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@studio/ui")>()),
  useToast: () => ({ show: () => {} }),
}));

type Sent = {
  body: Record<string, unknown>;
  say: (line: object) => Promise<void>;
  signal: AbortSignal;
};

/** The Studio's side: every suggestion request stays open until the test ends it. */
let sent: Sent[];
let saved: unknown[];
let refuse: { status: number; message: string } | null;
let refuseModel: boolean;

beforeEach(() => {
  [sent, saved, refuse, refuseModel] = [[], [], null, false];
  // jsdom has no layout: the model menu asks for these.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url === "/api/ai/suggest") {
      if (refuse) return Response.json({ message: refuse.message }, { status: refuse.status });
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          init.signal!.addEventListener("abort", () => controller.error(new Error("aborted")));
          sent.push({
            body,
            signal: init.signal!,
            say: (line) =>
              act(async () => {
                controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
                await new Promise((r) => setTimeout(r, 5));
              }),
          });
        },
      });
      return new Response(stream);
    }
    if (url === "/api/ai/model") {
      saved.push(body);
      return refuseModel ? Response.json({ message: "Not possible." }, { status: 409 }) : Response.json({});
    }
    if (url === "/api/ai/connection")
      return Response.json({ connected: [{ provider: "openai" }, { provider: "deepseek" }] });
    if (url === "/api/ai/model?provider=openai")
      return Response.json({ models: ["gpt-a", "gpt-b"], typed: true, note: null });
    return Response.json({ models: ["deepseek-a"], typed: true, note: null });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openai: AiUse = {
  provider: "openai",
  model: "gpt-a",
  connected: ["openai"],
  team: false,
  mayConnect: true,
};

/** A field with a selection the test chooses, and the writing help under it. */
function Host({
  start = "Hello brave world",
  select = [6, 11],
  use = openai,
  maxChars,
}: {
  start?: string;
  select?: [number, number];
  use?: AiUse;
  maxChars?: number;
}) {
  const ai = useAiChoice("t", use)!;
  const [text, setText] = useState(start);
  const now = useRef({ text, select });
  now.current = { text, select };
  const field = useMemo<AiField>(
    () => ({
      read: () => ({
        value: now.current.text,
        start: now.current.select[0],
        end: now.current.select[1],
      }),
      apply: (snapshot, target, suggestion) => {
        const next = applySuggestion(now.current.text, snapshot, target, suggestion);
        if (next !== null) setText(next);
        return next !== null;
      },
    }),
    [],
  );
  return (
    <>
      <textarea aria-label="Post" value={text} onChange={(e) => setText(e.target.value)} />
      <AiAssist csrfToken="t" ai={ai} fieldLabel="Post text" field={field} app="shop" maxChars={maxChars} />
    </>
  );
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const message = () => screen.getByRole("textbox", { name: /\?/ });
const answers = () => screen.queryAllByTestId("ai-answer").map((a) => a.textContent);
const post = () => (screen.getByLabelText("Post") as HTMLTextAreaElement).value;

describe("AiAssist", () => {
  it("shows three buttons and sends nothing when a chat opens", async () => {
    render(<Host />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Draft", "Rewrite", "Shorten"]);
    await userEvent.click(button("Rewrite"));
    expect(document.activeElement).toBe(message());
    expect(screen.getByTestId("ai-original").textContent).toBe("brave");
    expect(sent).toEqual([]);
  });

  it("names the group and says which field it works on without putting the field's label on a control", () => {
    render(<Host />);
    const group = screen.getByRole("group", { name: "AI writing help" });
    expect(group.textContent).toContain("Works on Post text.");
    // A label attribute naming the field would make getByLabel("Post text") match more than the field itself.
    expect(group.innerHTML).not.toMatch(/aria-label="[^"]*Post text/);
  });

  it("asks for a key first when the person has none", async () => {
    render(<Host use={{ provider: null, model: null, connected: [], team: false, mayConnect: true }} />);
    await userEvent.click(button("Draft"));
    expect(screen.getByRole("link", { name: "Open Settings" }).getAttribute("href")).toBe("/settings#ai");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    // The focus is still on the button that opened it.
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("link", { name: "Open Settings" })).toBeNull();
    expect(document.activeElement).toBe(button("Draft"));
  });
});

describe("the chat", () => {
  it("writes the answer as it arrives and puts it in the place of the selected text", async () => {
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.type(message(), "Calmer{Enter}");
    expect(sent[0]!.body).toEqual({
      action: "rewrite",
      instruction: "Calmer",
      text: "brave",
      app: "shop",
      provider: "openai",
      model: "gpt-a",
      stream: true,
    });
    expect(screen.getByText("Waiting for ChatGPT (OpenAI)")).toBeTruthy();
    await sent[0]!.say({ text: "qui" });
    expect(answers()).toEqual(["qui"]);
    expect(screen.queryByRole("button", { name: "Replace the selected text" })).toBeNull();
    await sent[0]!.say({ text: "et" });
    await sent[0]!.say({ done: true });
    expect(answers()).toEqual(["quiet"]);
    expect(post()).toBe("Hello brave world");
    await userEvent.click(button("Replace the selected text"));
    expect(post()).toBe("Hello quiet world");
    expect(screen.queryByTestId("ai-answer")).toBeNull();
    expect(document.activeElement).toBe(button("Rewrite"));
  });

  it("carries the chat on: the next message goes out with the answers before it", async () => {
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.click(button("Send"));
    await sent[0]!.say({ text: "bold" });
    await sent[0]!.say({ done: true });
    expect((button("Send") as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(message(), "Softer{Enter}");
    expect(sent[1]!.body).toMatchObject({ turns: [{ answer: "bold", ask: "Softer" }] });
    await sent[1]!.say({ text: "mild" });
    await sent[1]!.say({ done: true });
    expect(answers()).toEqual(["bold", "mild"]);
    // Any answer can be used, not only the last one.
    await userEvent.click(screen.getAllByRole("button", { name: "Replace the selected text" })[0]!);
    expect(post()).toBe("Hello bold world");
  });

  it("stops on request, tells the server, and keeps the part that was written", async () => {
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.click(button("Send"));
    await sent[0]!.say({ text: "bo" });
    await userEvent.click(button("Stop"));
    expect(sent[0]!.signal.aborted).toBe(true);
    expect(screen.getByText("Stopped. You can still use this part.")).toBeTruthy();
    expect(answers()).toEqual(["bo"]);
    expect(button("Replace the selected text")).toBeTruthy();
  });

  it("starts a new line with Shift and Enter, and does not send a word that is being composed", async () => {
    render(<Host select={[0, 0]} />);
    await userEvent.click(button("Draft"));
    await userEvent.type(message(), "One{Shift>}{Enter}{/Shift}Two");
    fireEvent.keyDown(message(), { key: "Enter", isComposing: true });
    expect((message() as HTMLTextAreaElement).value).toBe("One\nTwo");
    expect(sent).toEqual([]);
  });

  it("explains a refusal and tries again with the same message", async () => {
    refuse = { status: 409, message: "The provider refused your key." };
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.type(message(), "Calmer{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("The provider refused your key.");
    refuse = null;
    await userEvent.click(button("Try again"));
    expect(sent[0]!.body).toMatchObject({ instruction: "Calmer" });
    await sent[0]!.say({ text: "qu" });
    await sent[0]!.say({ error: "cut_off", message: "The answer was cut off." });
    expect(screen.getByRole("alert").textContent).toBe("The answer was cut off.");
    expect(answers()).toEqual(["qu"]);
  });

  it("does not touch a text that changed meanwhile", async () => {
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.click(button("Send"));
    await sent[0]!.say({ text: "bold" });
    await sent[0]!.say({ done: true });
    await userEvent.type(screen.getByLabelText("Post"), "!");
    await userEvent.click(button("Replace the selected text"));
    expect(post()).toBe("Hello brave world!");
    expect(screen.getByRole("alert").textContent).toContain("Your text has changed since this chat began");
    await userEvent.click(button("New chat"));
    expect(answers()).toEqual([]);
  });

  it("puts a draft where the cursor is when it is inserted", async () => {
    const { rerender } = render(<Host start="Start end" select={[0, 0]} />);
    await userEvent.click(button("Draft"));
    await userEvent.type(message(), "A word{Enter}");
    expect(sent[0]!.body).not.toHaveProperty("text");
    await sent[0]!.say({ text: "middle " });
    await sent[0]!.say({ done: true });
    rerender(<Host start="Start end" select={[6, 6]} />);
    await userEvent.click(button("Insert at the cursor"));
    expect(post()).toBe("Start middleend");
  });

  it("closes with Escape and opens again where it was", async () => {
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.click(button("Send"));
    await sent[0]!.say({ text: "bold" });
    await sent[0]!.say({ done: true });
    await userEvent.keyboard("{Escape}");
    expect(answers()).toEqual([]);
    expect(document.activeElement).toBe(button("Rewrite"));
    await userEvent.click(button("Rewrite"));
    expect(answers()).toEqual(["bold"]);
    await userEvent.click(button("Shorten"));
    expect(answers()).toEqual([]);
  });

  it("shows exactly what is sent, with the message being typed and the limit", async () => {
    render(<Host maxChars={160} />);
    await userEvent.click(button("Shorten"));
    await userEvent.type(message(), "Keep the date");
    const instruction = screen.getByTestId("ai-sent-instruction").textContent;
    expect(instruction).toContain("at most 160 characters");
    expect(instruction).toContain("The person's instruction: Keep the date");
    expect(screen.getAllByTestId("ai-sent-message").map((m) => m.textContent)).toEqual(["brave"]);
  });

  it("says when a shortened text is over the limit", async () => {
    render(<Host maxChars={5} />);
    await userEvent.click(button("Shorten"));
    await userEvent.click(button("Send"));
    await sent[0]!.say({ text: "far too long" });
    await sent[0]!.say({ done: true });
    expect(screen.getByText(/This is 12 characters, over the limit of 5/)).toBeTruthy();
  });
});

describe("the model menu", () => {
  it("lists the models of every key, also of one added meanwhile, and uses the chosen one", async () => {
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.click(button("Model: gpt-a"));
    const menu = within(await screen.findByRole("dialog", { name: "Choose a model" }));
    await waitFor(() => expect(menu.getAllByRole("option")).toHaveLength(3));
    expect(menu.getByRole("option", { name: /gpt-a/ }).textContent).toContain("in use");
    await userEvent.click(menu.getByRole("option", { name: "deepseek-a" }));
    expect(saved).toEqual([{ provider: "deepseek", model: "deepseek-a" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(button("Send"));
    expect(sent[0]!.body).toMatchObject({ provider: "deepseek", model: "deepseek-a" });
  });

  it("holds Send back until a model is chosen, and takes a typed id", async () => {
    render(
      <Host
        use={{ provider: "openai", model: null, connected: ["openai"], team: false, mayConnect: true }}
      />,
    );
    await userEvent.click(button("Rewrite"));
    expect((button("Send") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Choose a model to send\./)).toBeTruthy();
    await userEvent.click(button("Choose a model"));
    await screen.findByRole("option", { name: "gpt-b" });
    await userEvent.keyboard("gpt-new{Enter}");
    expect(saved).toEqual([{ provider: "openai", model: "gpt-new" }]);
    expect((button("Send") as HTMLButtonElement).disabled).toBe(false);
  });

  it("goes back to the model before when the choice could not be saved", async () => {
    refuseModel = true;
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.click(button("Model: gpt-a"));
    await userEvent.click(await screen.findByRole("option", { name: "gpt-b" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The model was not changed. Not possible.");
    expect(button("Model: gpt-a")).toBeTruthy();
  });

  it("closes only itself with Escape", async () => {
    render(<Host />);
    await userEvent.click(button("Rewrite"));
    await userEvent.click(button("Model: gpt-a"));
    await screen.findByRole("option", { name: "gpt-b" });
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(message()).toBeTruthy();
  });
});

describe("Settings panels", () => {
  const stored = (provider: "anthropic" | "openai", over = {}) => ({
    provider,
    checkedAt: "10 Jan 2027, 09:00",
    model: "mock-model",
    mask: "••••••••••••wxyz",
    shared: false,
    ...over,
  });
  const connection = (over: Partial<Parameters<typeof AiConnectionPanel>[0]> = {}) =>
    renderToStaticMarkup(
      <AiConnectionPanel
        csrfToken="t"
        startAt="openai"
        inUse={null}
        connected={[]}
        team={null}
        canUse
        canConnect
        {...over}
      />,
    );

  it("lists every provider and asks for that provider's key in a password field", () => {
    const html = connection({ startAt: "anthropic" });
    for (const name of [
      "Claude (Anthropic)",
      "ChatGPT (OpenAI)",
      "DeepSeek",
      "GLM (Z.ai)",
      "Command Code",
      "OpenRouter",
    ])
      expect(html).toContain(name);
    expect(html).toContain("Anthropic API key");
    expect(html).toContain("Not connected");
    expect(html).toContain('type="password"');
    expect(html).toContain("Check and connect key");
  });

  it("says Connected and shows the saved key masked, never as a value", () => {
    const html = connection({ inUse: "openai", connected: [stored("openai")] });
    expect(html).toContain("ChatGPT (OpenAI) (in use)");
    expect(html).toContain("Check and replace key");
    expect(html).toContain("Remove my key");
    expect(html).toContain("Your model is mock-model.");
    expect(html).toMatch(/type="password"[^>]*placeholder="•{12}wxyz"/);
    expect(html).toContain("This is your saved key.");
    expect(html).not.toContain(">Use ChatGPT");
    expect(html).not.toMatch(/type="password"[^>]*value="[^"]+"/);
  });

  it("offers to switch to a connected provider that is not in use", () => {
    const html = connection({
      startAt: "anthropic",
      inUse: "openai",
      connected: [stored("openai"), stored("anthropic")],
    });
    expect(html).toContain("Use Claude (Anthropic)");
    expect(html).toContain("Suggestions come from ChatGPT (OpenAI).");
  });

  it("lets a member who may not connect providers only switch between stored keys and remove them", () => {
    const own = { inUse: "openai" as const, connected: [stored("openai"), stored("anthropic")] };
    const html = connection({ canConnect: false, startAt: "anthropic", ...own });
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain("Share with the team");
    expect(html).toContain("Remove my key");
    expect(html).toContain("Use Claude (Anthropic)");
    expect(connection({ canConnect: false, canUse: false, startAt: "anthropic", ...own })).not.toContain(
      "Use Claude",
    );
  });

  it("offers to share a new key, and shows whether a stored one is shared", () => {
    const sharing = (html: string) =>
      /<input [^>]*id="ai-share"[^>]*>/.exec(html)![0].replace(/class="[^"]*"/, "");
    expect(sharing(connection())).toContain("checked");
    const own = (shared: boolean) =>
      connection({ inUse: "openai", connected: [stored("openai", { shared, model: null })] });
    expect(sharing(own(true))).toContain("checked");
    expect(own(true)).toContain("Until then your team cannot write with this key.");
    expect(sharing(own(false))).not.toContain("checked");
    expect(own(false)).not.toContain("Until then your team");
  });

  it("tells somebody without a key of their own what the team writes with", () => {
    const inUse = { provider: "openai" as const, model: "gpt-a", by: "Ana" };
    const html = renderToStaticMarkup(<TeamAiCard inUse={inUse} />);
    expect(html).toContain(
      "You write with ChatGPT (OpenAI) and the model gpt-a. Ana connected it for the team.",
    );
    expect(html).not.toContain("<input");
    expect(renderToStaticMarkup(<TeamAiCard inUse={{ ...inUse, model: null }} />)).toContain(
      "has not chosen a model yet",
    );
    expect(renderToStaticMarkup(<TeamAiCard inUse={null} />)).toContain("Ask an Owner");
    expect(connection({ team: inUse })).toContain("which Ana connected for the team");
  });

  it("asks for the key again when the saved one can no longer be read, and says when no model is chosen", () => {
    const html = connection({ inUse: "openai", connected: [stored("openai", { mask: null, model: null })] });
    expect(html).toContain("Your saved key can no longer be read. Paste it again.");
    expect(html).not.toContain("placeholder=");
    expect(html).toContain("You have not chosen a model yet.");
  });
});
