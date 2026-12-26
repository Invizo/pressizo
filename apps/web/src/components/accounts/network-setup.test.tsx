// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@studio/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { redirectUri } from "@studio/networks/accounts/config";
import type { NetworkId } from "@studio/networks/media-limits";
import { callbackAddresses } from "@studio/networks/setup-guides";
import { NetworkSetup } from "./network-setup";
import type { NetworkView, SetupView } from "./accounts-manager";
import { APP, networkView, setupView } from "./testing";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh }) }));

beforeEach(() => {
  localStorage.clear();
  refresh.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(id: NetworkId, setup: Partial<SetupView> = {}, over: Partial<NetworkView> = {}) {
  const view = networkView(id, { setup: setupView(setup), ready: !!setup.secretSaved, ...over });
  render(
    <ToastProvider>
      <NetworkSetup network={view} csrfToken="t" />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^(Set up|Change) / }));
  return within(screen.getByRole("dialog"));
}
const stored = {
  source: "stored",
  clientId: "x-id",
  secretSaved: true,
  updatedAt: "2026-12-21T10:00:00.000Z",
} as const;
const step = (d: ReturnType<typeof open>, name: RegExp) => d.getByRole("button", { name });
const isOpen = (el: HTMLElement) => el.getAttribute("aria-expanded") === "true";
const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("the setup steps", () => {
  it("open one at a time, and a click closes the open one again", () => {
    const d = open("x");
    const first = step(d, /^Create an app/);
    const second = step(d, /^Set up user authentication/);
    expect([isOpen(first), isOpen(second)]).toEqual([true, false]);
    fireEvent.click(second);
    expect([isOpen(first), isOpen(second)]).toEqual([false, true]);
    fireEvent.click(second);
    expect(isOpen(second)).toBe(false);
  });

  it("Done ticks the step, opens the next one and puts the keyboard there", async () => {
    const d = open("x");
    fireEvent.click(d.getByRole("button", { name: "Done, next step" }));
    const first = step(d, /^Create an app/);
    const second = step(d, /^Set up user authentication/);
    expect(first.textContent).toContain("done");
    expect(isOpen(second)).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(second));
    expect(d.getByText("1 of 3 steps done")).toBeTruthy();
  });

  it("a ticked step can be set back", () => {
    const d = open("x");
    fireEvent.click(d.getByRole("button", { name: "Done, next step" }));
    fireEvent.click(step(d, /^Create an app/));
    fireEvent.click(d.getByRole("button", { name: "Not done yet" }));
    expect(d.getByText("0 of 3 steps done")).toBeTruthy();
  });

  it("remembers the ticks when the popup is closed and opened again, and nothing else", () => {
    const d = open("x");
    fireEvent.click(d.getByRole("button", { name: "Done, next step" }));
    fireEvent.click(d.getByRole("button", { name: "Done, next step" }));
    fireEvent.change(d.getByLabelText("Client secret"), { target: { value: "typed-secret" } });
    cleanup();
    const again = open("x");
    expect(again.getByText("2 of 3 steps done")).toBeTruthy();
    expect(isOpen(step(again, /^Paste the two values/))).toBe(true);
    expect((again.getByLabelText("Client secret") as HTMLInputElement).value).toBe("");
    expect(JSON.stringify({ ...localStorage })).not.toContain("typed-secret");
  });

  it("shows the exact address where it is needed, with a button that copies it", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const d = open("linkedin");
    fireEvent.click(step(d, /^Register the callback address/));
    expect(d.getByTestId("callback-linkedin").textContent).toBe(redirectUri(APP, "linkedin"));
    fireEvent.click(d.getByRole("button", { name: "Copy LinkedIn callback address" }));
    expect(writeText).toHaveBeenCalledWith(redirectUri(APP, "linkedin"));
    await waitFor(() => expect(d.getByRole("status").textContent).toContain("Copied"));
  });

  it("closed steps cannot be reached with the keyboard", () => {
    const d = open("x");
    const panel = document.getElementById(step(d, /^Paste the two values/).getAttribute("aria-controls")!)!;
    expect(panel.hidden).toBe(true);
  });

  it("what the Studio asks for and the app review open and close", () => {
    open("x");
    const details = [...document.querySelectorAll("details")];
    expect(details.map((el) => el.querySelector("summary")!.textContent)).toEqual([
      "What the Studio will ask for",
      "App review",
    ]);
    expect(details.every((el) => !el.open)).toBe(true);
  });

  it("the portal link opens in a new tab", () => {
    const link = open("x").getAllByRole("link", { name: /Open X developer console/ })[0]!;
    expect(link.getAttribute("href")).toBe("https://console.x.com");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows what to know about the address beside the address", () => {
    const view = networkView("threads");
    const d = open("threads", {}, { guide: { ...view.guide!, addressNote: "Threads only takes https." } });
    expect(d.getByTestId("address-note").textContent).toBe("Threads only takes https.");
  });
});

describe("the choice above the steps", () => {
  it("LinkedIn: company pages change the steps, and the choice is saved with the values", async () => {
    const fetch = reply(200, { message: "LinkedIn setup saved." });
    vi.stubGlobal("fetch", fetch);
    const d = open("linkedin", { access: "profile" });
    expect(step(d, /^Add two products/)).toBeTruthy();
    fireEvent.click(d.getByRole("radio", { name: /^Company pages/ }));
    expect(d.queryByRole("button", { name: /^Add two products/ })).toBeNull();
    fireEvent.click(step(d, /^Request the company page product/));
    expect(d.getByText("Community Management API")).toBeTruthy();
    fireEvent.click(step(d, /^Paste the two values/));
    fireEvent.change(d.getByLabelText("Client ID"), { target: { value: "id" } });
    fireEvent.change(d.getByLabelText("Client secret"), { target: { value: "s" } });
    fireEvent.click(d.getByRole("button", { name: "Save setup" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const sent = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(sent).toEqual({ clientId: "id", clientSecret: "s", access: "pages" });
  });

  it("LinkedIn starts with the kind that was saved", () => {
    const d = open("linkedin", { ...stored, access: "pages" });
    expect((d.getByRole("radio", { name: /^Company pages/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("Facebook: Instagram is a switchable extra that the server is not told about", async () => {
    const fetch = reply(200, {});
    vi.stubGlobal("fetch", fetch);
    const d = open("facebook");
    expect(d.queryByRole("button", { name: /^Set up the Instagram use case/ })).toBeNull();
    fireEvent.click(d.getByRole("radio", { name: /Instagram/ }));
    expect(step(d, /^Set up the Instagram use case/)).toBeTruthy();
    for (const address of callbackAddresses(APP, "facebook")) expect(d.getByText(address)).toBeTruthy();
    expect(d.getByText("Saving this covers Facebook and Instagram.")).toBeTruthy();
    fireEvent.click(step(d, /^Paste the two values/));
    fireEvent.click(d.getByRole("button", { name: "Save setup" }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const sent = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(sent).toEqual({ clientId: "", clientSecret: "" });
  });

  it("adding Instagram opens its step, also when the values are saved already", () => {
    for (const saved of [stored, { source: "environment", lockedByServer: true } as const]) {
      cleanup();
      localStorage.clear();
      const d = open("facebook", saved, { ready: true });
      expect(isOpen(step(d, /^Paste the two values/))).toBe(true);
      fireEvent.click(d.getByRole("radio", { name: /Instagram/ }));
      expect(isOpen(step(d, /^Set up the Instagram use case/))).toBe(true);
      expect(d.getByText("4 of 5 steps done")).toBeTruthy();
    }
  });

  it("the Instagram card has the Instagram steps from the start; X, Threads and YouTube have no choice", () => {
    expect(step(open("instagram"), /^Set up the Instagram use case/)).toBeTruthy();
    for (const id of ["x", "threads", "youtube"] as const) {
      cleanup();
      expect(open(id).queryAllByRole("radio"), id).toEqual([]);
    }
  });
});

describe("the two values", () => {
  it("a typed secret is hidden until Show is pressed; a saved one cannot be shown", () => {
    const d = open("x", stored);
    const secret = d.getByLabelText("Client secret") as HTMLInputElement;
    const show = d.getByRole("button", { name: "Show secret" }) as HTMLButtonElement;
    expect([secret.type, show.disabled]).toEqual(["password", true]);
    fireEvent.change(secret, { target: { value: "typed" } });
    fireEvent.click(show);
    expect(secret.type).toBe("text");
    fireEvent.click(d.getByRole("button", { name: "Hide secret" }));
    expect(secret.type).toBe("password");
  });

  it("a saved setup opens at the values, with every step ticked and no secret", () => {
    const d = open("x", stored);
    expect(isOpen(step(d, /^Paste the two values/))).toBe(true);
    expect(d.getByText("3 of 3 steps done")).toBeTruthy();
    expect((d.getByLabelText("Client ID") as HTMLInputElement).value).toBe("x-id");
    const secret = d.getByLabelText("Client secret") as HTMLInputElement;
    expect([secret.value, secret.placeholder]).toEqual(["", "Saved. Type a new value to replace it."]);
  });

  it("values that can no longer be read are asked for again", () => {
    const d = open("x", { source: "stored", unreadable: true });
    expect(isOpen(step(d, /^Paste the two values/))).toBe(true);
    expect(d.getByText(/can no longer be read/)).toBeTruthy();
  });

  it("a refused save names the missing field next to it and opens that step", async () => {
    vi.stubGlobal("fetch", reply(422, { message: "Enter the Client secret.", field: "clientSecret" }));
    const d = open("x");
    fireEvent.click(step(d, /^Paste the two values/));
    fireEvent.click(d.getByRole("button", { name: "Save setup" }));
    expect((await d.findByRole("alert")).textContent).toBe("Enter the Client secret.");
    expect(d.getByLabelText("Client secret").getAttribute("aria-invalid")).toBe("true");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("when the server sets the values it says so and has no fields", () => {
    const d = open("x", { source: "environment", lockedByServer: true }, { ready: true });
    expect(d.getByTestId("source-server").textContent).toContain("Set by the server");
    expect(document.querySelector("form")).toBeNull();
    expect(d.queryByRole("button", { name: "Save setup" })).toBeNull();
  });

  it("asks for confirmation before removing", () => {
    const d = open("x", stored);
    expect(d.queryByText("Remove the X setup?")).toBeNull();
    fireEvent.click(d.getByRole("button", { name: "Remove setup" }));
    expect(d.getByText("Remove the X setup?")).toBeTruthy();
  });
});
