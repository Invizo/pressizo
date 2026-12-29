// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SCOPE_TEXT } from "@studio/core/tools/scopes";
import type { RequestView } from "@studio/core/tools/oauth/authorize";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consentText as t } from "../../lib/consent-text";
import { ConsentForm } from "./consent-form";

const VIEW: RequestView = {
  name: "Test Tool",
  site: { host: "tool.example", checked: true },
  target: { kind: "computer", host: "localhost:51234" },
  scopes: ["read", "write", "publish", "docs"],
  connection: null,
};
const open = vi.fn();
let answer: () => Promise<Response>;
let sent: { path: string; headers: Record<string, string>; body: unknown }[];

beforeEach(() => {
  sent = [];
  answer = async () => new Response(JSON.stringify({ location: "http://localhost:51234/callback?code=c" }));
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    sent.push({
      path,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    return answer();
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const show = (view: Partial<RequestView> = {}, limits = { readOnly: false, publishing: true }) =>
  render(
    <ConsentForm
      query="client_id=x&state=s"
      view={{ ...VIEW, ...view }}
      account={{ name: "Example Owner", email: "owner@example.com" }}
      limits={limits}
      csrfToken="t"
      open={open}
    />,
  );
const box = (scope: keyof typeof SCOPE_TEXT) =>
  screen.getByRole("checkbox", { name: new RegExp(`^${SCOPE_TEXT[scope].label}`) }) as HTMLInputElement;
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("what the member sees before allowing a tool", () => {
  it("names the site, where the answer goes, the account and each scope in plain words", () => {
    show();
    const text = document.body.textContent!;
    for (const part of [
      "tool.example",
      t.targetComputer("localhost:51234"),
      "Example Owner",
      "owner@example.com",
      t.intro,
      SCOPE_TEXT.read.description,
      SCOPE_TEXT.write.description,
      SCOPE_TEXT.publish.description,
      SCOPE_TEXT.docs.description,
    ])
      expect(text).toContain(part);
  });

  it("names the connection its code belongs to, and the apps it is limited to", () => {
    show();
    expect(screen.queryByText(t.connection)).toBeNull();
    cleanup();
    show({ connection: { name: "Shop texts", apps: ["Shop", "Notes"] } });
    expect(screen.getByText(t.connection)).toBeTruthy();
    expect(screen.getByText("Shop texts")).toBeTruthy();
    expect(screen.getByText("only for Shop, Notes")).toBeTruthy();
  });

  it("has chosen reading and writing, and neither publishing nor docs", () => {
    show();
    expect((["read", "write", "publish", "docs"] as const).map((s) => box(s).checked)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("has chosen docs when the connection may read them: they were chosen when it was made", () => {
    show({ connection: { name: "Shop texts", apps: null } });
    expect((["read", "write", "publish", "docs"] as const).map((s) => box(s).checked)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    cleanup();
    show({ connection: { name: "Shop texts", apps: null }, scopes: ["read", "write"] });
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  });

  it("marks a site that is only the tool's own claim, and says when there is none", () => {
    show({ site: { host: "tool.example", checked: false } });
    expect(document.body.textContent).toContain(t.siteClaimed("tool.example"));
    cleanup();
    show({ site: null, target: { kind: "app", scheme: "cursor:" } });
    expect(document.body.textContent).toContain(t.siteUnknown);
    expect(document.body.textContent).toContain(t.targetApp("cursor:"));
  });

  it("says when the workspace's settings take the effect away", () => {
    show({}, { readOnly: false, publishing: false });
    expect(document.body.textContent).toContain(t.publishingOffNow);
    cleanup();
    show({}, { readOnly: true, publishing: true });
    expect(document.body.textContent!.split(t.readOnlyNow)).toHaveLength(3);
  });
});

describe("the member's answer", () => {
  it("Allow sends the request as it came with the chosen scopes, then opens the tool's address", async () => {
    show();
    fireEvent.click(box("write"));
    press(t.allow);
    await waitFor(() => expect(open).toHaveBeenCalledWith("http://localhost:51234/callback?code=c"));
    expect(sent).toEqual([
      {
        path: "/api/oauth/consent",
        headers: { "content-type": "application/json", "x-csrf-token": "t" },
        body: { query: "client_id=x&state=s", allow: true, scopes: ["read"] },
      },
    ]);
    expect(screen.getByRole("status").textContent).toBe(t.allowed("Test Tool"));
  });

  it("Do not allow tells the tool", async () => {
    show();
    press(t.deny);
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(sent[0]!.body).toEqual({ query: "client_id=x&state=s", allow: false, scopes: [] });
    expect(screen.getByRole("status").textContent).toBe(t.denied("Test Tool"));
  });

  it("with nothing chosen it says so and sends nothing", () => {
    show({ scopes: ["publish"] });
    press(t.allow);
    expect(screen.getByRole("alert").textContent).toBe(t.chooseOne);
    expect(sent).toEqual([]);
  });

  it("shows the Studio's reason when it was refused, and can be tried again", async () => {
    answer = async () => new Response(JSON.stringify({ message: "Tools are off." }), { status: 403 });
    show();
    press(t.allow);
    expect((await screen.findByRole("alert")).textContent).toBe("Tools are off.");
    expect(open).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: t.allow }) as HTMLButtonElement).disabled).toBe(false);
    answer = async () => Promise.reject(new Error("offline"));
    press(t.allow);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(t.failed));
  });
});
