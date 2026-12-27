// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { integrationsText as t } from "../../lib/integrations-text";
import { ConnectGitHub } from "./connect-github";

/** What would have been posted to GitHub: jsdom does not navigate. */
let posted: { action: string; manifest: string }[] = [];

beforeEach(() => {
  posted = [];
  vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) {
    posted.push({
      action: this.action,
      manifest: this.querySelector<HTMLInputElement>("[name=manifest]")!.value,
    });
    this.remove();
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const answer = (status: number, body: unknown) => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
const toGitHub = { url: "https://github.example/settings/apps/new?state=s", manifest: "{}" };
const button = () => screen.getByRole("button") as HTMLButtonElement;
const show = (webhookWillBeActive = true) =>
  render(<ConnectGitHub csrfToken="t" webhookWillBeActive={webhookWillBeActive} />);

describe("Connect with GitHub before the App exists", () => {
  it("is one button without a question, described by what GitHub asks next", () => {
    show();
    expect(button().textContent).toBe(t.connectGithub);
    expect(screen.queryByRole("textbox")).toBeNull();
    const description = document.getElementById(button().getAttribute("aria-describedby")!)!;
    expect(description.textContent).toBe(t.connectOnce);
    cleanup();
    show(false);
    expect(document.body.textContent).toContain(t.createLocalNote);
  });

  it("goes to GitHub at once, without a window, and is sent only once", async () => {
    const fetchMock = answer(200, toGitHub);
    show();
    fireEvent.click(button());
    fireEvent.click(button());
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(posted).toEqual([{ action: toGitHub.url, manifest: "{}" }]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/github/app/create");
    expect(JSON.parse(String(init.body))).toEqual({ organization: null });
    expect(button().textContent).toBe(t.creating);
    expect(button().disabled).toBe(true);
  });

  it("says why it did not work and can be pressed again", async () => {
    answer(409, { error: "exists", message: "The App is set up already." });
    show();
    fireEvent.click(button());
    expect((await screen.findByRole("alert")).textContent).toBe("The App is set up already.");
    expect(button().disabled).toBe(false);
    expect(posted).toEqual([]);
  });

  it("is ready again when Back restores the page", async () => {
    answer(200, toGitHub);
    show();
    fireEvent.click(button());
    await waitFor(() => expect(posted).toHaveLength(1));
    const back = new Event("pageshow");
    Object.defineProperty(back, "persisted", { value: true });
    fireEvent(window, back);
    expect(button().disabled).toBe(false);
  });
});
