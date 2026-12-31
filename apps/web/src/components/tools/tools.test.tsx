// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import type { ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toolsText as t } from "../../lib/tools-text";
import { reachOf } from "./connect";
import { OlderApps, OthersTools, Scripts, type ToolRowView } from "./connected-apps";
import type { Person } from "./people-picker";
import { ToolSettingsForm, ToolsState } from "./settings";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

beforeAll(() => {
  // jsdom has no layout: the select menu asks for these.
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
});

let answer: { status: number; body: unknown } | "offline";
let calls: { method: string; path: string; body: unknown; csrf: string | null }[];
beforeEach(() => {
  calls = [];
  answer = { status: 200, body: {} };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push({
      method: init.method!,
      path,
      body: init.body ? JSON.parse(String(init.body)) : null,
      csrf: new Headers(init.headers).get("x-csrf-token"),
    });
    if (answer === "offline") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const show = (node: ReactElement) => render(<ToastProvider>{node}</ToastProvider>);
const row = (over: Partial<ToolRowView> = {}): ToolRowView => ({
  id: "row-1",
  kind: "token",
  name: "Nightly report",
  scopes: ["read"],
  origin: "ends in wxyz",
  dates: "Works until 1 Jan 2027",
  lastUsed: t.neverUsed,
  limit: null,
  ended: false,
  member: null,
  mayEnd: true,
  ...over,
});
const own = (over: Partial<Parameters<typeof Scripts>[0]> = {}) => (
  <Scripts
    rows={[]}
    mayConnect
    csrfToken="csrf"
    apps={[
      { slug: "shop", name: "Shop" },
      { slug: "notes", name: "Notes" },
    ]}
    timeZone="UTC"
    readOnly={false}
    publishing={false}
    apiAddress="https://studio.example.com/api/v1"
    {...over}
  />
);
const openDialog = async () => {
  await userEvent.click(screen.getByRole("button", { name: t.create }));
  return within(await screen.findByRole("dialog"));
};

describe("workspace settings", () => {
  const OFF = { access: "off", readOnly: false, publishing: false } as const;
  const person = (id: string, name: string, roleId: string, roleName: string): Person => ({
    id,
    name,
    email: `${id}@example.com`,
    roleId,
    roleName,
    isOwner: false,
    scopes: ["read", "write"],
    apps: null,
  });
  const choices = {
    people: [person("m1", "Test Editor", "r1", "Editor"), person("m2", "Test Writer", "r2", "Writer")],
    roles: [
      { id: "r1", name: "Editor" },
      { id: "r2", name: "Writer" },
      { id: "r3", name: "Viewer" },
    ],
  };

  it("sends nothing until Save, then the whole choice", async () => {
    show(<ToolSettingsForm saved={OFF} csrfToken="csrf" {...choices} />);
    expect(screen.getByText(t.settingsOff)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: new RegExp(`^${t.accessEveryone}`) }));
    await userEvent.click(screen.getByRole("checkbox", { name: new RegExp(`^${t.publishing}`) }));
    expect(calls).toEqual([]);
    expect(screen.getByText(t.unsaved)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: t.save }));
    expect(calls).toEqual([
      {
        method: "PUT",
        path: "/api/tools/settings",
        body: { access: "everyone", readOnly: false, publishing: true },
        csrf: "csrf",
      },
    ]);
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    // The page with the new state can take a moment. The form does not call the choice unsaved until then.
    expect(screen.queryByText(t.unsaved)).toBeNull();
    expect(screen.queryByText(t.settingsOff)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: t.save }).disabled).toBe(true);
  });

  it("keeps the choice and says why when saving fails", async () => {
    show(<ToolSettingsForm saved={OFF} csrfToken="csrf" {...choices} />);
    await userEvent.click(screen.getByRole("radio", { name: new RegExp(`^${t.accessOwners}`) }));
    answer = "offline";
    await userEvent.click(screen.getByRole("button", { name: t.save }));
    expect((await screen.findByRole("alert")).textContent).toBe(t.noNetwork);
    const owners = screen.getByRole<HTMLInputElement>("radio", { name: new RegExp(`^${t.accessOwners}`) });
    expect(owners.checked).toBe(true);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("chosen roles and people: at least one, then both lists are sent", async () => {
    show(<ToolSettingsForm saved={OFF} csrfToken="csrf" {...choices} />);
    await userEvent.click(screen.getByRole("radio", { name: new RegExp(`^${t.accessChosen}`) }));
    await userEvent.click(screen.getByRole("button", { name: t.save }));
    expect((await screen.findByRole("alert")).textContent).toBe(t.chosenNobody);
    expect(calls).toEqual([]);
    // A role that nobody has yet can be chosen here: whoever gets it later may create their own.
    await userEvent.click(screen.getByRole("checkbox", { name: /^Viewer/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /^Test Writer/ }));
    await userEvent.click(screen.getByRole("button", { name: t.save }));
    expect(calls.map((c) => c.body)).toEqual([
      { access: "chosen", readOnly: false, publishing: false, roles: ["r3"], members: ["m2"] },
    ]);
  });

  it("shows what was chosen before", () => {
    const saved = { ...OFF, access: "chosen" as const, roles: ["r1"], members: ["m2"] };
    show(<ToolSettingsForm saved={saved} csrfToken="csrf" {...choices} />);
    const ticked = screen
      .getAllByRole<HTMLInputElement>("checkbox")
      .filter((box) => box.checked)
      .map((box) => box.closest("label")!.textContent);
    expect(ticked).toHaveLength(2);
    expect(ticked[0]).toMatch(/^Editor/);
    expect(ticked[1]).toMatch(/^Test Writer/);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: t.save }).disabled).toBe(true);
  });

  it("tells other members the state and who can change it", () => {
    show(<ToolsState settings={OFF} mayConnect={false} />);
    expect(screen.getByRole("heading", { name: t.offTitle })).toBeTruthy();
    expect(screen.getByText(t.offBody)).toBeTruthy();
    cleanup();
    show(<ToolsState settings={{ ...OFF, access: "owners" }} mayConnect={false} />);
    expect(screen.getByRole("heading", { name: t.notYouTitle })).toBeTruthy();
    cleanup();
    show(<ToolsState settings={{ access: "everyone", readOnly: true, publishing: true }} mayConnect />);
    expect(screen.getByText(t.readOnlyNote)).toBeTruthy();
    cleanup();
    show(<ToolsState settings={OFF} mayConnect={false} forTokens />);
    expect(screen.getByRole("heading", { name: t.tokensOffTitle })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    show(<ToolsState settings={OFF} mayConnect={false} forTokens mayChange />);
    expect(screen.getByRole("link", { name: t.openMcp }).getAttribute("href")).toBe("/developers/mcp");
  });
});

describe("the address", () => {
  it("knows which addresses the servers of a tool can reach", () => {
    for (const local of ["http://localhost:3000/mcp", "http://127.0.0.1/mcp", "http://[::1]:3000/mcp"])
      expect(reachOf(local), local).toBe("local");
    expect(reachOf("http://studio.example.com/mcp")).toBe("insecure");
    expect(reachOf("https://studio.example.com/mcp")).toBe("public");
    expect(reachOf("https://localhost.example.com/mcp")).toBe("public");
  });
});

/** Presses End access on a row, reads what it means and says yes. */
async function endAccess(name: string, means: string, member: string | null = null) {
  await userEvent.click(screen.getByRole("button", { name: t.endLabel(name, member) }));
  const dialog = within(await screen.findByRole("dialog", { name: t.endTitle(name) }));
  expect(dialog.getByText(means)).toBeTruthy();
  await userEvent.click(dialog.getByRole("button", { name: t.end }));
}

describe("own tokens and apps", () => {
  it("nothing yet: the address of the API and its description, and no empty list", () => {
    show(own());
    expect(screen.getByLabelText<HTMLTextAreaElement>(t.baseLabel).value).toBe(
      "https://studio.example.com/api/v1",
    );
    expect(screen.getByRole("link", { name: t.description }).getAttribute("href")).toBe(
      "/api/v1/openapi.json",
    );
    expect(screen.queryByRole("list", { name: t.tokensHeading })).toBeNull();
    expect(screen.queryByRole("list", { name: t.olderHeading })).toBeNull();
  });

  it("creates a token, shows it once and forgets it", async () => {
    show(own());
    const dialog = await openDialog();
    const box = (name: string) => dialog.getByRole<HTMLInputElement>("checkbox", { name: new RegExp(name) });
    expect(box("^Read").checked).toBe(true);
    expect(box("^Publish").checked).toBe(false);
    expect(dialog.getByText(new RegExp(t.publishingOff))).toBeTruthy();
    await userEvent.type(dialog.getByLabelText(t.nameLabel), "Nightly report");
    await userEvent.click(box("^Write"));
    await userEvent.click(dialog.getByRole("radio", { name: t.someApps }));
    await userEvent.click(box("^Shop"));
    answer = { status: 201, body: { id: "new", name: "Nightly report", token: "ivz_pat_test-only" } };
    await userEvent.click(dialog.getByRole("button", { name: t.createSubmit }));
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/tools/tokens",
        body: { name: "Nightly report", scopes: ["read", "write"], days: 90, apps: ["shop"] },
        csrf: "csrf",
      },
    ]);
    const shown = await screen.findByLabelText<HTMLTextAreaElement>(t.onceLabel);
    expect(shown.value).toBe("ivz_pat_test-only");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(router.refresh).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: t.onceDone }));
    expect(screen.queryByLabelText(t.onceLabel)).toBeNull();
    // The button that had focus is gone, so focus goes to the heading and not to the top of the page.
    expect(document.activeElement?.id).toBe("own-tools");
  });

  it("keeps what was typed when it fails, with the reason at the field", async () => {
    show(own());
    const dialog = await openDialog();
    const name = dialog.getByLabelText<HTMLInputElement>(t.nameLabel);
    await userEvent.type(name, "Nightly report");
    answer = "offline";
    await userEvent.click(dialog.getByRole("button", { name: t.createSubmit }));
    expect((await dialog.findByRole("alert")).textContent).toBe(t.noNetwork);
    expect(name.value).toBe("Nightly report");
    answer = { status: 400, body: { error: "invalid_input", field: "name", message: "Give it a name." } };
    await userEvent.click(dialog.getByRole("button", { name: t.createSubmit }));
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    expect(dialog.getByText("Give it a name.")).toBeTruthy();
    expect(name.value).toBe("Nightly report");
  });

  it("does not ask about apps when there is only one", async () => {
    show(own({ apps: [{ slug: "shop", name: "Shop" }] }));
    const dialog = await openDialog();
    expect(dialog.queryByText(t.appsLegend)).toBeNull();
  });

  it("ends an app and a token at their own addresses, and says when that failed", async () => {
    show(
      <>
        {own({ rows: [row()] })}
        <OlderApps
          csrfToken="csrf"
          rows={[row({ id: "app-1", kind: "app", name: "Claude", origin: null })]}
        />
      </>,
    );
    await endAccess("Claude", t.endAppBody);
    await waitFor(() => expect(document.activeElement?.id).toBe("older-apps"));
    await endAccess("Nightly report", t.endTokenBody);
    expect(calls.map((c) => [c.method, c.path])).toEqual([
      ["DELETE", "/api/tools/apps/app-1"],
      ["DELETE", "/api/tools/tokens/row-1"],
    ]);
    expect(router.refresh).toHaveBeenCalledTimes(2);
    answer = { status: 404, body: { message: "That token was not found." } };
    await endAccess("Nightly report", t.endTokenBody);
    expect(await screen.findByText("That token was not found.")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("asks before it ends access, and Cancel ends nothing", async () => {
    show(own({ rows: [row()] }));
    await userEvent.click(screen.getByRole("button", { name: t.endLabel("Nightly report", null) }));
    const dialog = within(await screen.findByRole("dialog", { name: t.endTitle("Nightly report") }));
    await userEvent.click(dialog.getByRole("button", { name: t.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
  });

  it("takes the new token off the page once its access has ended, and leaves another one there", async () => {
    show(own({ rows: [row({ id: "new", name: "Fresh" }), row()] }));
    const dialog = await openDialog();
    await userEvent.type(dialog.getByLabelText(t.nameLabel), "Fresh");
    answer = { status: 201, body: { id: "new", name: "Fresh", token: "ivz_pat_test-only" } };
    await userEvent.click(dialog.getByRole("button", { name: t.createSubmit }));
    await screen.findByLabelText(t.onceLabel);
    answer = { status: 200, body: {} };
    await endAccess("Nightly report", t.endTokenBody);
    expect(screen.getByLabelText(t.onceLabel)).toBeTruthy();
    await endAccess("Fresh", t.endTokenBody);
    await waitFor(() => expect(screen.queryByLabelText(t.onceLabel)).toBeNull());
  });

  it("while the member may not connect: what exists can be ended, nothing new can be made", () => {
    show(own({ mayConnect: false, rows: [row({ ended: true })] }));
    expect(screen.getByText(t.paused)).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.create })).toBeNull();
    expect(screen.queryByLabelText(t.baseLabel)).toBeNull();
    expect(screen.getByText(t.ended)).toBeTruthy();
    expect(screen.getByRole("button", { name: t.removeLabel("Nightly report", null) })).toBeTruthy();
  });
});

describe("a manager's view of the others", () => {
  it("names the member on every row and ends their access", async () => {
    show(
      <OthersTools
        heading={t.othersTokensHeading}
        csrfToken="csrf"
        rows={[row({ member: "Test writer" })]}
      />,
    );
    const item = within(screen.getByRole("list", { name: t.othersTokensHeading })).getByRole("listitem");
    expect(item.textContent).toContain("Test writer");
    expect(item.textContent).toContain(t.kindToken);
    await endAccess("Nightly report", t.endTokenBody, "Test writer");
    expect(calls.map((c) => c.path)).toEqual(["/api/tools/tokens/row-1"]);
    await waitFor(() => expect(document.activeElement?.id).toBe("others-tools"));
  });

  it("an Owner's cannot be ended by a manager who is no Owner", () => {
    show(
      <OthersTools
        heading={t.othersTokensHeading}
        csrfToken="csrf"
        rows={[row({ member: "Test owner", mayEnd: false })]}
      />,
    );
    expect(screen.getByText(t.ownersEnd)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
