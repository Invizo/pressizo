// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@studio/ui";
import type { ComponentProps, ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_TOOLS } from "../../lib/ai-tools";
import { connectionsText as t } from "../../lib/connections-text";
import { toolsText } from "../../lib/tools-text";
import { HowToConnect } from "./connect";
import { OthersConnections, OwnConnections, type ConnectionRowView } from "./connections";
import { CreateConnection } from "./create-connection";
import type { Person } from "./people-picker";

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
const person = (id: string, name: string, role: string, over: Partial<Person> = {}): Person => ({
  id,
  name,
  email: `${id}@example.com`,
  roleId: role.toLowerCase(),
  roleName: role,
  isOwner: role === "Owner",
  scopes: ["read", "write", "publish"],
  apps: null,
  ...over,
});
const ME = person("me", "Test Owner", "Owner");
const EDITOR = person("ed", "Test Editor", "Editor");
const EDITOR2 = person("ed2", "Second Editor", "Editor", { apps: ["notes"] });
const VIEWER = person("vi", "Test Viewer", "Viewer", { scopes: ["read"] });
const APPS = [
  { slug: "notes", name: "Notes" },
  { slug: "shop", name: "Shop" },
];
const ADDRESS = "https://studio.example.com/mcp";
const shared = {
  only: null,
  apps: APPS,
  address: ADDRESS,
  timeZone: "UTC",
  readOnly: false,
  publishing: true,
  csrfToken: "csrf",
};
const MANAGE = {
  people: [ME, EDITOR, EDITOR2, VIEWER],
  roles: ["Owner", "Editor", "Viewer", "Writer"].map((name) => ({ id: name.toLowerCase(), name })),
  isOwner: true,
};
const wizard = (over: Partial<ComponentProps<typeof CreateConnection>> = {}) => (
  <CreateConnection me={ME} mayOwn manage={MANAGE} asks={["What is planned?"]} {...shared} {...over} />
);
async function open(node: ReactElement = wizard()) {
  show(node);
  await userEvent.click(screen.getByRole("button", { name: t.create }));
  return within(await screen.findByRole("dialog"));
}
type Dialog = Awaited<ReturnType<typeof open>>;
const press = (dialog: Dialog, name: string) => userEvent.click(dialog.getByRole("button", { name }));
const radio = (dialog: Dialog, name: string) =>
  userEvent.click(dialog.getByRole("radio", { name: new RegExp(`^${name}`) }));
const box = (dialog: Dialog, name: string) =>
  dialog.getByRole<HTMLInputElement>("checkbox", { name: new RegExp(`^${name}`) });

describe("creating a connection, step by step", () => {
  it("for a role: one request for its people, then a different code for each", async () => {
    const dialog = await open();
    await radio(dialog, t.whoRoles);
    expect(box(dialog, "Writer").disabled).toBe(true);
    await userEvent.click(box(dialog, "Editor"));
    await userEvent.click(box(dialog, "Viewer"));
    await press(dialog, t.next);

    expect(document.activeElement?.textContent).toContain(t.whatHeading);
    expect([box(dialog, "Read"), box(dialog, "Write"), box(dialog, "Publish")].map((b) => b.checked)).toEqual(
      [true, true, false],
    );
    expect(dialog.getByText(t.noEffectFor("Test Viewer"))).toBeTruthy();
    await radio(dialog, t.appsSome);
    await userEvent.click(box(dialog, "Shop"));
    await press(dialog, t.next);

    // What each person really gets: the choice, cut to their role and their apps.
    const [first, second, third] = dialog
      .getAllByRole("listitem")
      .filter((li) => li.textContent?.includes(", ")) as [HTMLElement, HTMLElement, HTMLElement];
    expect(first.textContent).toBe("Test Editor, EditorReadWrite draftsShop");
    expect(second.textContent).toBe(`Second Editor, EditorReadWrite drafts${t.checkNoApp}`);
    expect(third.textContent).toBe("Test Viewer, ViewerReadShop");
    expect(calls).toEqual([]);

    const made = [
      { id: "1", code: "aaaaaaaaaaaaaaaa", memberId: "ed" },
      { id: "2", code: "bbbbbbbbbbbbbbbb", memberId: "ed2" },
      { id: "3", code: "cccccccccccccccc", memberId: "vi" },
    ];
    answer = { status: 201, body: { ok: true, made } };
    await press(dialog, t.submit(3));
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/tools/connections/members",
        body: {
          name: "AI tools",
          scopes: ["read", "write"],
          apps: ["shop"],
          days: null,
          members: ["ed", "ed2", "vi"],
        },
        csrf: "csrf",
      },
    ]);
    expect(await dialog.findByText(t.codesMany)).toBeTruthy();
    for (const [name, code] of [
      ["Test Editor", "a"],
      ["Second Editor", "b"],
      ["Test Viewer", "c"],
    ] as const)
      expect(dialog.getByLabelText<HTMLTextAreaElement>(t.commandFor(name)).value).toBe(
        `claude mcp add --transport http pressizo ${ADDRESS}/${code.repeat(16)}`,
      );
    await pick(dialog, "ChatGPT");
    expect(dialog.getByLabelText<HTMLTextAreaElement>(t.addressFor("Test Viewer")).value).toBe(
      `${ADDRESS}/${"c".repeat(16)}`,
    );
    expect(router.refresh).toHaveBeenCalled();
    // The connections exist now, so no step leads back to change them.
    expect(dialog.queryByRole("button", { name: t.back })).toBeNull();
    expect(dialog.queryByRole("button", { name: t.steps.what })).toBeNull();
  });

  it("copies all codes with the names they are for", async () => {
    userEvent.setup();
    const dialog = await open();
    await radio(dialog, t.whoPeople);
    await userEvent.click(box(dialog, "Test Editor"));
    await userEvent.click(box(dialog, "Test Viewer"));
    await press(dialog, t.next);
    await press(dialog, t.next);
    const made = [
      { id: "1", code: "aaaaaaaaaaaaaaaa", memberId: "ed" },
      { id: "3", code: "cccccccccccccccc", memberId: "vi" },
    ];
    answer = { status: 201, body: { ok: true, made } };
    await press(dialog, t.submit(2));
    await userEvent.click(await dialog.findByRole("button", { name: t.copyAll }));
    const line = (code: string) => `claude mcp add --transport http pressizo ${ADDRESS}/${code}`;
    expect(await navigator.clipboard.readText()).toBe(
      `Test Editor\n${line("aaaaaaaaaaaaaaaa")}\n\nTest Viewer\n${line("cccccccccccccccc")}`,
    );
  });

  it("for oneself: the own address, and questions to try", async () => {
    const dialog = await open();
    await press(dialog, t.next);
    const name = dialog.getByLabelText(t.nameLabel);
    await userEvent.clear(name);
    await userEvent.type(name, "Claude Code");
    await press(dialog, t.next);
    answer = {
      status: 201,
      body: { ok: true, made: [{ id: "1", code: "dddddddddddddddd", memberId: "me" }] },
    };
    await press(dialog, t.submit(1));
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      ["/api/tools/connections", { name: "Claude Code", scopes: ["read", "write"], apps: null, days: null }],
    ]);
    expect(await dialog.findByText(t.codesOwn)).toBeTruthy();
    expect(dialog.getByText("What is planned?")).toBeTruthy();
  });

  it("has chosen docs for somebody who works with them, and never publishing", async () => {
    const writer = person("wr", "Test Writer", "Writer", { scopes: ["read", "write", "docs"] });
    const dialog = await open(wizard({ me: writer, manage: null }));
    const chosen = ["Read", "Write", "Publish", "Docs"].map((name) => box(dialog, name).checked);
    expect(chosen).toEqual([true, true, false, true]);
  });

  it("without the permission to manage there is no question who it is for", async () => {
    const dialog = await open(wizard({ me: EDITOR, manage: null }));
    expect(dialog.getByRole("heading", { name: new RegExp(t.whatHeading) })).toBeTruthy();
    expect(dialog.queryByText(t.whoHeading)).toBeNull();
  });

  it("a manager who may not have their own chooses from the others", async () => {
    const manage = { ...MANAGE, people: [EDITOR, VIEWER], isOwner: false };
    const dialog = await open(wizard({ me: person("ad", "Test Admin", "Admin"), mayOwn: false, manage }));
    expect(dialog.queryByRole("radio", { name: new RegExp(`^${t.whoMe}`) })).toBeNull();
    expect(dialog.getByText(t.ownersAside)).toBeTruthy();
    expect(box(dialog, "Test Editor")).toBeTruthy();
  });

  it("says in each step what is missing", async () => {
    const dialog = await open();
    const says = async (text: string) => expect((await dialog.findByRole("alert")).textContent).toBe(text);
    await radio(dialog, t.whoPeople);
    await press(dialog, t.next);
    await says(t.needPeople);
    await radio(dialog, t.whoRoles);
    await press(dialog, t.next);
    await says(t.needRole);
    await radio(dialog, t.whoMe);
    await press(dialog, t.next);
    await userEvent.click(box(dialog, "Read"));
    await userEvent.click(box(dialog, "Write"));
    await press(dialog, t.next);
    await says(t.needScope);
    await userEvent.click(box(dialog, "Read"));
    await radio(dialog, t.appsSome);
    await press(dialog, t.next);
    await says(t.needApp);
    expect(calls).toEqual([]);
  });

  it("a refusal opens the step it is about, and nothing that was chosen is lost", async () => {
    const dialog = await open();
    await radio(dialog, t.whoPeople);
    await userEvent.click(box(dialog, "Test Viewer"));
    await press(dialog, t.next);
    await press(dialog, t.next);
    answer = "offline";
    await press(dialog, t.submit(1));
    expect((await dialog.findByRole("alert")).textContent).toBe(toolsText.noNetwork);
    answer = { status: 400, body: { error: "invalid_input", field: "members", message: "They have left." } };
    await press(dialog, t.submit(1));
    expect(await dialog.findByText("They have left.")).toBeTruthy();
    expect(dialog.getByRole("heading", { name: new RegExp(t.whoHeading.replace("?", "\\?")) })).toBeTruthy();
    expect(box(dialog, "Test Viewer").checked).toBe(true);
  });
});

async function pick(scope: Pick<typeof screen, "getByRole">, name: string) {
  await userEvent.click(scope.getByRole("combobox", { name: t.toolLabel }));
  await userEvent.click(await screen.findByRole("option", { name }));
}

describe("how to connect", () => {
  const CODE = "aaaaaaaaaaaaaaaa";
  const copied = () =>
    [...document.querySelectorAll<HTMLTextAreaElement>("textarea")].map((field) => field.value);

  it("starts with Claude Code", () => {
    show(<HowToConnect address={ADDRESS} code={CODE} asks={[]} />);
    expect(screen.getByRole("combobox", { name: t.toolLabel }).textContent).toBe("Claude Code");
    expect(copied()).toContain(`claude mcp add --transport http pressizo ${ADDRESS}/${CODE}`);
  });

  it("offers every tool, each with its steps and the address of this connection", async () => {
    show(<HowToConnect address={ADDRESS} code={CODE} asks={[]} />);
    for (const tool of AI_TOOLS) {
      await pick(screen, tool.name);
      expect(screen.getAllByRole("listitem"), tool.name).toHaveLength(tool.steps.length);
      expect(copied(), tool.name).toContain(tool.line(`${ADDRESS}/${CODE}`));
    }
  });

  it("on localhost: the reason instead of steps for a tool that connects from its maker's servers", async () => {
    show(<HowToConnect address="http://localhost:3000/mcp" code={CODE} asks={[]} />);
    for (const name of ["Claude apps", "ChatGPT", "Grok", "Muse"]) {
      await pick(screen, name);
      expect(screen.getByText(toolsText.localNote("localhost:3000", name))).toBeTruthy();
      expect(copied(), name).toEqual([]);
    }
    await pick(screen, "Codex");
    expect(copied()).toEqual([
      `codex mcp add pressizo --url http://localhost:3000/mcp/${CODE}`,
      "codex mcp login pressizo",
    ]);
    await pick(screen, "Another tool");
    expect(screen.getByText(toolsText.localOther("localhost:3000"))).toBeTruthy();
    expect(copied()).toEqual([`http://localhost:3000/mcp/${CODE}`]);
  });

  it("without https: says what the maker's servers need", async () => {
    show(<HowToConnect address="http://studio.example.com/mcp" code={CODE} asks={[]} />);
    await pick(screen, "ChatGPT");
    expect(screen.getByText(toolsText.insecureNote("studio.example.com", "ChatGPT"))).toBeTruthy();
    expect(copied()).toEqual([]);
  });
});

const row = (over: Partial<ConnectionRowView> = {}): ConnectionRowView => ({
  id: "c1",
  code: "aaaaaaaaaaaaaaaa",
  name: "Claude",
  scopes: ["read", "write"],
  apps: null,
  appNames: null,
  state: "on",
  until: null,
  used: t.unused,
  person: VIEWER,
  madeBy: "Test Admin",
  signedIn: [],
  rights: { change: true, end: true, why: null },
  ...over,
});

describe("the connections of others", () => {
  const others = (rows: ConnectionRowView[]) =>
    show(<OthersConnections rows={rows} create={null} {...shared} />);

  it("names the person, the role and what has no effect", () => {
    others([row()]);
    const item = within(screen.getByRole("list", { name: t.othersHeading })).getByRole("listitem");
    for (const text of ["Test Viewer", "Viewer", t.unused, t.madeBy("Test Admin")])
      expect(item.textContent).toContain(text);
    expect(item.textContent).toContain(t.noEffect("Write drafts", "Viewer"));
  });

  it("shows the code, pauses, resumes and ends", async () => {
    others([row(), row({ id: "c2", name: "Script", state: "paused" })]);
    const codeButton = screen.getByRole("button", { name: t.showLabel("Claude", "Test Viewer") });
    expect(codeButton.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(codeButton);
    expect(screen.getByLabelText<HTMLTextAreaElement>(t.commandFor("Claude Code")).value).toContain(
      "/mcp/aaaaaaaaaaaaaaaa",
    );
    await userEvent.click(screen.getByRole("button", { name: t.pauseLabel("Claude", "Test Viewer") }));
    await userEvent.click(screen.getByRole("button", { name: t.resumeLabel("Script", "Test Viewer") }));
    await userEvent.click(screen.getByRole("button", { name: t.endLabel("Claude", "Test Viewer") }));
    const ask = within(await screen.findByRole("dialog", { name: t.endTitle("Claude", "Test Viewer") }));
    expect(calls).toHaveLength(2);
    await userEvent.click(ask.getByRole("button", { name: t.endConfirm }));
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
      ["PATCH", "/api/tools/connections/c1", { paused: true }],
      ["PATCH", "/api/tools/connections/c2", { paused: false }],
      ["DELETE", "/api/tools/connections/c1", null],
    ]);
    await waitFor(() => expect(document.activeElement?.id).toBe("others-connections"));
  });

  it("changes the limits and keeps the end date unless another is chosen", async () => {
    others([row({ until: "1 Jan 2027", apps: ["shop"], appNames: "Shop" })]);
    await userEvent.click(screen.getByRole("button", { name: t.changeLabel("Claude", "Test Viewer") }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(box(dialog, "Shop").checked).toBe(true);
    expect(dialog.getByRole("combobox", { name: t.daysLabel }).textContent).toBe(t.daysKeep("1 Jan 2027"));
    await userEvent.click(box(dialog, "Write"));
    await userEvent.click(dialog.getByRole("button", { name: t.save }));
    expect(calls.map((c) => [c.method, c.body])).toEqual([
      ["PATCH", { name: "Claude", scopes: ["read"], apps: ["shop"] }],
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.refresh).toHaveBeenCalled();
  });

  it("an Owner's is locked for a manager who is no Owner, with the reason", () => {
    const why = "Only an Owner can change it.";
    others([row({ person: ME, rights: { change: false, end: false, why } })]);
    expect(screen.getByText(why)).toBeTruthy();
    for (const label of [t.changeLabel, t.pauseLabel, t.endLabel])
      expect(screen.queryByRole("button", { name: label("Claude", "Test Owner") })).toBeNull();
  });

  it("can be searched once there are many", async () => {
    others([
      row({ id: "ed", person: EDITOR }),
      ...Array.from({ length: 7 }, (_, i) => row({ id: `v${i}`, name: `Tool ${i}` })),
    ]);
    const search = screen.getByRole("searchbox", { name: t.search });
    await userEvent.type(search, "editor");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await userEvent.type(search, "zzz");
    expect(screen.getByRole("status").textContent).toBe(t.searchEmpty("editorzzz"));
  });

  it("says when there are none, and holds the button for a manager without their own", () => {
    others([]);
    expect(screen.getByText(t.othersEmpty)).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.create })).toBeNull();
    cleanup();
    const create = { me: ME, mayOwn: false, manage: MANAGE, asks: [], ...shared };
    show(<OthersConnections rows={[]} create={create} {...shared} />);
    expect(screen.getByRole("button", { name: t.create })).toBeTruthy();
  });
});

describe("one's own connections", () => {
  it("nothing yet: says what comes next, for both kinds of member", () => {
    show(<OwnConnections rows={[]} create={null} asks={[]} {...shared} />);
    expect(screen.getByText(new RegExp(t.ownEmptyMayNot))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.create })).toBeNull();
  });

  it("gives more to a tool that is signed in, only where the member says so", async () => {
    const mine = row({
      person: ME,
      scopes: ["read", "write", "publish"],
      signedIn: [{ name: "Claude Code", scopes: ["read", "write"] }],
    });
    show(<OwnConnections rows={[mine]} create={null} asks={[]} {...shared} />);
    await userEvent.click(screen.getByRole("button", { name: t.changeLabel("Claude", null) }));
    const dialog = within(await screen.findByRole("dialog"));
    // Publishing was on before and the tool did without: nothing is chosen for the member.
    const also = (scope: string) =>
      dialog.queryByRole<HTMLInputElement>("checkbox", { name: t.alsoFor(scope, "Claude Code") });
    expect([also("Publish")!.checked, also("Docs"), also("Read")]).toEqual([false, null, null]);
    // What they turn on now is meant for the tool they have.
    await userEvent.click(box(dialog, "Docs"));
    expect([also("Publish")!.checked, also("Docs")!.checked]).toEqual([false, true]);
    await userEvent.click(dialog.getByRole("button", { name: t.save }));
    expect(calls.map((c) => c.body)).toEqual([
      { name: "Claude", scopes: ["read", "write", "publish", "docs"], apps: null, signedIn: ["docs"] },
    ]);
    expect(await screen.findByText(t.givenToast("Claude", "Claude Code"))).toBeTruthy();
  });

  it("asks nothing for a tool that has everything, or while none is signed in", async () => {
    const all = ["read", "write"] as const;
    show(
      <OwnConnections
        rows={[row({ person: ME, signedIn: [{ name: "Claude Code", scopes: all }] })]}
        create={null}
        asks={[]}
        {...shared}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: t.changeLabel("Claude", null) }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("checkbox", { name: /^Also give/ })).toBeNull();
    await userEvent.click(box(dialog, "Docs"));
    await userEvent.click(dialog.getByRole("checkbox", { name: t.alsoFor("Docs", "Claude Code") }));
    await userEvent.click(dialog.getByRole("button", { name: t.save }));
    expect(calls.map((c) => c.body)).toEqual([
      { name: "Claude", scopes: ["read", "write", "docs"], apps: null },
    ]);
  });

  it("one that somebody else made can be ended but not changed; an ended one can only be removed", async () => {
    const locked = { change: false, end: true, why: "Someone else set this up." };
    show(
      <OwnConnections
        rows={[
          row({ person: EDITOR, rights: locked }),
          row({ id: "c2", name: "Old", state: "ended", until: "1 Jan 2026", person: EDITOR, rights: locked }),
        ]}
        create={null}
        asks={[]}
        {...shared}
      />,
    );
    expect(screen.queryByRole("button", { name: t.changeLabel("Claude", null) })).toBeNull();
    expect(screen.getByRole("button", { name: t.endLabel("Claude", null) })).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.showLabel("Old", null) })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: t.removeLabel("Old", null) }));
    expect(calls.map((c) => [c.method, c.path])).toEqual([["DELETE", "/api/tools/connections/c2"]]);
  });
});
