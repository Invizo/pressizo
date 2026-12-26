// @vitest-environment jsdom
import { ToastProvider } from "@studio/ui";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoticesMenu, REFRESH_MS } from "./notices-menu";

const push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push }) }));

type Item = { id: string; message: string; link: string | null; read: boolean; createdAt: string };
let items: Item[] = [];
let answer = 200;
let posted: unknown[] = [];
const notice = (id: string, message: string, over: Partial<Item> = {}): Item => ({
  id,
  message,
  link: `/posts/${id}`,
  read: false,
  createdAt: "2026-12-25T09:00:00.000Z",
  ...over,
});
const visible = (state: "visible" | "hidden") =>
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
const gets = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method !== "POST").length;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function open() {
  render(
    <ToastProvider>
      <NoticesMenu csrfToken="t" timeZone="Europe/Berlin" />
    </ToastProvider>,
  );
  await pass(0);
}
const toasts = () => within(screen.getByRole("region", { name: /^Notifications/ }));

beforeEach(() => {
  vi.useFakeTimers();
  visible("visible");
  items = [];
  answer = 200;
  posted = [];
  push.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { id?: string };
        posted.push(body);
        items = items.map((n) => (!body.id || n.id === body.id ? { ...n, read: true } : n));
        return Response.json({ ok: true });
      }
      if (answer !== 200) return Response.json({}, { status: answer });
      return Response.json({ unread: items.filter((n) => !n.read).length, items });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("notifications in an open Studio", () => {
  it("counts what was waiting already without announcing it", async () => {
    items = [notice("1", "Wren sent a post for approval: Hello")];
    await open();
    expect(screen.getByTestId("notices-unread").textContent).toBe("1 unread");
    expect(toasts().queryByText(/Wren/)).toBeNull();
  });

  it("announces a new one by itself, once, and opens it as read", async () => {
    await open();
    items = [notice("7", 'The scheduled post "Sync stock" was published.')];
    await pass(REFRESH_MS);
    expect(toasts().getByText('The scheduled post "Sync stock" was published.')).toBeTruthy();
    expect(screen.getByTestId("notices-unread").textContent).toBe("1 unread");
    fireEvent.click(toasts().getByRole("button", { name: "Open" }));
    await pass(0);
    expect(push).toHaveBeenCalledWith("/posts/7");
    expect(posted).toEqual([{ id: "7" }]);
    expect(screen.queryByTestId("notices-unread")).toBeNull();
    await pass(REFRESH_MS);
    expect(toasts().queryByText(/Sync stock/)).toBeNull();
  });

  it("announces several at once as one, which opens the list", async () => {
    await open();
    items = [notice("1", "First"), notice("2", "Second"), notice("3", "Read elsewhere", { read: true })];
    await pass(REFRESH_MS);
    expect(toasts().getByText("2 new notifications")).toBeTruthy();
    fireEvent.click(toasts().getByRole("button", { name: "Show" }));
    await pass(0);
    const panel = within(screen.getByRole("dialog", { name: "Notifications" }));
    expect(panel.getByText(/First/)).toBeTruthy();
    expect(panel.getByText(/Second/)).toBeTruthy();
  });

  it("asks nothing while the page is hidden, and at once when it is shown again", async () => {
    await open();
    const before = gets();
    visible("hidden");
    await pass(REFRESH_MS * 3);
    expect(gets()).toBe(before);
    visible("visible");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(0);
    expect(gets()).toBe(before + 1);
  });

  it("a missed refresh keeps the list that was loaded, and stops asking once signed out", async () => {
    items = [notice("1", "First")];
    await open();
    fireEvent.click(screen.getByTestId("notices-button"));
    await pass(0);
    answer = 503;
    await pass(REFRESH_MS);
    expect(screen.getByRole("dialog").textContent).toContain("First");
    answer = 401;
    await pass(REFRESH_MS);
    const before = gets();
    await pass(REFRESH_MS * 3);
    expect(gets()).toBe(before);
  });
});
