// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composeCoverPrompt } from "@studio/core/ai/cover-prompt";
import { aiCoverText as t, aiText } from "../../lib/ai-text";
import { editorText } from "../../lib/editor-text";
import { MakeCover } from "./make-cover";

type Call = { path: string; init: RequestInit };
let calls: Call[];
let answer: (path: string) => Response | Promise<Response>;
const picture = () => new Response(new Blob(["x"], { type: "image/jpeg" }));
const onUse = vi.fn();

beforeEach(() => {
  calls = [];
  onUse.mockReset();
  answer = (path) =>
    path === "/api/ai/cover" ? picture() : Response.json({ media: { id: "m1" } }, { status: 201 });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push({ path, init });
    return answer(path);
  });
  URL.createObjectURL = () => "blob:cover";
  URL.revokeObjectURL = () => {};
});
afterEach(cleanup);

const show = (over: Partial<ComponentProps<typeof MakeCover>> = {}) =>
  render(
    <MakeCover
      csrfToken="t"
      app="shop"
      title="Autumn sale"
      description="What is new"
      slug="autumn-sale"
      from={{ provider: "openai", hasModel: true }}
      team={false}
      mayConnect
      onUse={onUse}
      {...over}
    />,
  );
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

describe("Make with AI", () => {
  it("shows the exact text and who gets it, and sends nothing before Make picture", async () => {
    show();
    await press(t.open);
    await userEvent.type(screen.getByLabelText(t.wish), "In watercolour");
    const input = { title: "Autumn sale", description: "What is new", instruction: "In watercolour" };
    expect(screen.getByTestId("cover-sent").textContent).toBe(composeCoverPrompt(input));
    expect(screen.getByRole("dialog").textContent).toContain(t.intro("ChatGPT (OpenAI)", false));
    expect(calls).toEqual([]);

    await press(t.make);
    expect(await screen.findByTestId("cover-made")).toBeDefined();
    // It speaks of "the text below", which has gone.
    expect(screen.getByRole("dialog").textContent).not.toContain(t.intro("ChatGPT (OpenAI)", false));
    expect(calls.map((c) => c.path)).toEqual(["/api/ai/cover"]);
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ ...input, app: "shop", provider: "openai" });
  });

  it("keeps the picture only on Use as cover, and asks what it shows first", async () => {
    show();
    await press(t.open);
    await press(t.make);
    const use = await screen.findByRole("button", { name: editorText.coverUse });
    expect((use as HTMLButtonElement).disabled).toBe(true);
    expect(calls).toHaveLength(1);
    await userEvent.type(screen.getByLabelText(editorText.coverAltLabel), "Shelves in autumn light");
    await userEvent.click(use);
    await waitFor(() => expect(onUse).toHaveBeenCalledWith({ id: "m1" }, "Shelves in autumn light"));
    expect(calls[1]!.path).toBe("/api/media");
    expect(calls[1]!.init.headers).toMatchObject({
      "x-file-name": "autumn-sale-cover.jpg",
      "x-description": "Shelves%20in%20autumn%20light",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the picture and says why when it could not be added to the files", async () => {
    show();
    await press(t.open);
    await press(t.make);
    await userEvent.type(await screen.findByLabelText(editorText.coverAltLabel), "Shelves");
    answer = () => Response.json({ message: "The storage did not answer." }, { status: 502 });
    await press(editorText.coverUse);
    expect((await screen.findByRole("alert")).textContent).toBe("The storage did not answer.");
    expect(screen.getByTestId("cover-made")).toBeDefined();
    expect(onUse).not.toHaveBeenCalled();
  });

  it("says why no picture came, and keeps the person's words for the next try", async () => {
    answer = () => Response.json({ message: "ChatGPT refused." }, { status: 422 });
    show();
    await press(t.open);
    await userEvent.type(screen.getByLabelText(t.wish), "A hill");
    await press(t.make);
    expect((await screen.findByRole("alert")).textContent).toBe("ChatGPT refused.");
    await press(t.back);
    expect((screen.getByLabelText(t.wish) as HTMLTextAreaElement).value).toBe("A hill");
  });

  it("stops waiting on Cancel, and a late picture does not open anything", async () => {
    let arrive: (res: Response) => void = () => {};
    answer = () => new Promise((resolve) => (arrive = resolve));
    show();
    await press(t.open);
    await press(t.make);
    expect((await screen.findByRole("status")).textContent).toBe(t.making("ChatGPT (OpenAI)"));
    await press(aiText.cancel);
    expect(calls[0]!.init.signal!.aborted).toBe(true);
    arrive(picture());
    await press(t.open);
    expect(screen.queryByTestId("cover-made")).toBeNull();
    expect(screen.getByRole("button", { name: t.make })).toBeDefined();
  });

  it("needs a subject when the post has no title yet", async () => {
    show({ title: "", description: "" });
    await press(t.open);
    const make = screen.getByRole("button", { name: t.make }) as HTMLButtonElement;
    expect(make.disabled).toBe(true);
    expect(screen.getByText(t.wishNeeded)).toBeDefined();
    await userEvent.type(screen.getByLabelText(t.wish), "A hill");
    expect(make.disabled).toBe(false);
  });

  it("sends the person to Settings without a key that makes pictures, or without a picture model", async () => {
    show({ from: null });
    await press(t.open);
    expect(screen.getByRole("dialog").textContent).toContain("ChatGPT (OpenAI) or OpenRouter");
    expect(screen.getByRole("link", { name: aiText.notConnectedAction }).getAttribute("href")).toBe(
      "/settings#ai",
    );
    cleanup();
    show({ from: { provider: "openrouter", hasModel: false } });
    await press(t.open);
    expect(screen.getByRole("dialog").textContent).toContain(t.noModel("OpenRouter"));
    cleanup();
    // Settings has nothing for somebody who may not connect a provider.
    show({ from: null, mayConnect: false });
    await press(t.open);
    expect(screen.getByRole("dialog").textContent).toContain("Ask an Owner");
    expect(screen.queryByRole("link", { name: aiText.notConnectedAction })).toBeNull();
    expect(screen.queryByRole("button", { name: t.make })).toBeNull();
  });
});
