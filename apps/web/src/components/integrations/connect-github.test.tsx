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
const sent = (fetchMock: ReturnType<typeof answer>) => {
  const [path, init] = fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit];
  return { path, body: JSON.parse(String(init.body)) as unknown };
};

const connect = () => screen.getByRole("button", { name: t.connectGithub });
const answerButton = (label: string) =>
  screen.getByRole("button", { name: (name) => name.startsWith(label) }) as HTMLButtonElement;
const nameField = () => screen.getByLabelText(t.createOrgLabel) as HTMLInputElement;
function open(webhookWillBeActive = true) {
  render(<ConnectGitHub csrfToken="t" webhookWillBeActive={webhookWillBeActive} />);
  connect().focus();
  fireEvent.click(connect());
}

describe("Connect with GitHub before the App exists", () => {
  it("is one button, and asks where the repository is only after it is pressed", () => {
    render(<ConnectGitHub csrfToken="t" webhookWillBeActive />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(connect());
    expect(screen.getByRole("dialog", { name: t.connectTitle })).toBeTruthy();
    expect(answerButton(t.connectSelf)).toBeTruthy();
    expect(answerButton(t.connectOrg).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says what GitHub asks next and what the App may do", () => {
    open();
    const words = screen.getByRole("dialog").textContent!;
    for (const line of [t.connectOnce, t.connectPowers, t.connectLater]) expect(words).toContain(line);
    expect(words).not.toContain(t.createLocalNote);
    cleanup();
    open(false);
    expect(screen.getByRole("dialog").textContent).toContain(t.createLocalNote);
  });

  it("goes to GitHub at once for the person's own account", async () => {
    const fetchMock = answer(200, toGitHub);
    open();
    fireEvent.click(answerButton(t.connectSelf));
    await waitFor(() => expect(posted).toEqual([{ action: toGitHub.url, manifest: "{}" }]));
    expect(sent(fetchMock)).toEqual({ path: "/api/github/app/create", body: { organization: null } });
    expect(answerButton(t.creating).disabled).toBe(true);
  });

  it("asks an organization for its name, with the focus in the field", async () => {
    const fetchMock = answer(200, toGitHub);
    open();
    fireEvent.click(answerButton(t.connectOrg));
    expect(document.activeElement).toBe(nameField());
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(nameField(), { target: { value: "https://github.com/example-org/blog" } });
    fireEvent.click(screen.getByRole("button", { name: t.connectContinue }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(sent(fetchMock).body).toEqual({ organization: "https://github.com/example-org/blog" });
  });

  it("says a refused name at the field and keeps the window open", async () => {
    answer(422, { error: "organization", message: "Enter the organization's name." });
    open();
    fireEvent.click(answerButton(t.connectOrg));
    fireEvent.click(screen.getByRole("button", { name: t.connectContinue }));
    await screen.findByText("Enter the organization's name.");
    expect(nameField().getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(nameField());
    expect(posted).toEqual([]);
    fireEvent.change(nameField(), { target: { value: "x" } });
    expect(screen.queryByText("Enter the organization's name.")).toBeNull();
  });

  it("shows any other reason in the window and can be pressed again", async () => {
    answer(409, { error: "exists", message: "The App is set up already." });
    open();
    fireEvent.click(answerButton(t.connectSelf));
    expect((await screen.findByRole("alert")).textContent).toBe("The App is set up already.");
    expect(answerButton(t.connectSelf).disabled).toBe(false);
  });

  it("closes with Escape and with Cancel, sends nothing and gives the focus back", async () => {
    const fetchMock = answer(200, toGitHub);
    open();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(connect()));
    fireEvent.click(connect());
    fireEvent.click(screen.getByRole("button", { name: t.cancel }));
    await waitFor(() => expect(document.activeElement).toBe(connect()));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not leave for GitHub when the window was closed while the Studio was answering", async () => {
    let finish = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>(
            (resolve) => (finish = () => resolve(new Response(JSON.stringify(toGitHub), { status: 200 }))),
          ),
      ),
    );
    open();
    fireEvent.click(answerButton(t.connectSelf));
    fireEvent.click(screen.getByRole("button", { name: t.cancel }));
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toEqual([]);
  });

  it("is ready again when Back restores the page", async () => {
    answer(200, toGitHub);
    open();
    fireEvent.click(answerButton(t.connectSelf));
    await waitFor(() => expect(posted).toHaveLength(1));
    const back = new Event("pageshow");
    Object.defineProperty(back, "persisted", { value: true });
    fireEvent(window, back);
    expect(answerButton(t.connectSelf).disabled).toBe(false);
  });
});
