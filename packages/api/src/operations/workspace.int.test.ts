import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession, lookupSession } from "@studio/core/auth/sessions";
import { rateLimitCounters } from "@studio/core/db/schema";
import { notify } from "@studio/core/notifications/notify";
import { readToolSettings } from "@studio/core/tools/access";
import { createWebsiteKey, websiteAccessPaused } from "@studio/core/website/keys";
import { readWorkspaceName } from "@studio/core/workspace/name";
import { readTimeZone } from "@studio/core/workspace/time-zone";
import { CATALOGUE } from "../catalogue";
import { createStudioFixture, type AssistantOf, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let owner: AssistantOf;
let admin: AssistantOf;
let writer: AssistantOf;

beforeAll(async () => {
  fx = await createStudioFixture();
  owner = await fx.assistant("owner");
  admin = await fx.assistant("admin");
  writer = await fx.assistant("writer");
});
afterAll(() => fx.close());
beforeEach(() => fx.auth.db.delete(rateLimitCounters));

const refusal = async (who: AssistantOf, name: string, input: unknown = {}) => {
  const result = await who.call(name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { status: result.status, message: result.error.message };
};

describe("the settings of the workspace, for the assistant", () => {
  it("are out of reach for connected tools and for everybody but an Owner", async () => {
    const own = new Set(["workspace", "my_account", "connections"]);
    expect(CATALOGUE.filter((o) => own.has(o.area))).toEqual([]);
    for (const who of [admin, writer]) {
      expect((await refusal(who, "get_workspace")).status).toBe(403);
      expect((await refusal(who, "set_workspace_name", { name: "Mine" })).status).toBe(403);
      expect((await refusal(who, "pause_websites", { paused: true })).status).toBe(403);
    }
    expect(await readWorkspaceName(fx.auth.db)).toBe("");
  });

  it("change the name and the time zone, and refuse a zone that is none", async () => {
    await owner.ok("set_workspace_name", { name: "Example Agency" });
    expect(await owner.card("set_workspace_name", { name: "Example Studio" })).toMatchObject({
      item: null,
      link: "/settings",
      fields: [{ label: "Name", before: "Example Agency", after: "Example Studio" }],
    });
    expect(await owner.card("set_time_zone", { timeZone: "Asia/Dhaka" })).toMatchObject({
      fields: [{ label: "Time zone", before: "Europe/Berlin", after: "Asia/Dhaka" }],
    });
    await owner.ok("set_time_zone", { timeZone: "Asia/Dhaka" });
    expect((await readTimeZone(fx.auth.db, undefined)).zone).toBe("Asia/Dhaka");
    expect((await refusal(owner, "set_time_zone", { timeZone: "Moon/Base" })).status).toBe(400);
    expect((await readTimeZone(fx.auth.db, undefined)).zone).toBe("Asia/Dhaka");
  });

  it("change the rules for connected tools, which hold for the next call", async () => {
    const { token } = await fx.token({ scopes: ["read", "write"] });
    const rules = { access: "everyone", readOnly: true, publishing: false };
    const card = await owner.card("set_tool_rules", rules);
    expect(card).toMatchObject({
      access: true,
      link: "/developers/mcp",
      fields: [
        { label: "May only read", before: "No", after: "Yes" },
        { label: "May change what the public sees", before: "Yes", after: "No" },
      ],
    });
    await owner.ok("set_tool_rules", rules);
    expect(await readToolSettings(fx.auth.db)).toMatchObject(rules);
    expect(await fx.call(token, "create_idea", { text: "No" })).toMatchObject({ ok: false, status: 403 });
    const chosen = { access: "chosen", readOnly: false, publishing: true };
    expect((await refusal(owner, "set_tool_rules", chosen)).status).toBeGreaterThanOrEqual(400);
    const members = [writer.session.memberId];
    const { fields } = await owner.card("set_tool_rules", { ...chosen, members });
    expect(fields).toContainEqual({
      label: "Members",
      before: "",
      after: `${writer.session.member.name} (${writer.session.member.email})`,
    });
    await fx.settings({ access: "everyone", readOnly: false, publishing: true });
  });

  it("show website keys without the key, and end one", async () => {
    const made = await createWebsiteKey(
      { ...fx.auth.deps, db: fx.auth.db },
      { memberId: fx.auth.ownerId, email: "owner@example.com", name: "", ip: null },
      { name: "Main site", app: "gridora", perMinute: 60, days: null },
    );
    if (!made.ok) throw new Error(made.message);
    const shown = await owner.ok("get_workspace");
    expect(shown.websites.keys).toMatchObject([{ id: made.id, name: "Main site", app: "gridora" }]);
    expect(JSON.stringify(shown)).not.toContain(made.key);
    expect(await owner.card("end_website_key", { id: made.id })).toMatchObject({
      item: `Main site (ends with ${made.key.slice(-4)})`,
      public: true,
      destructive: true,
    });
    await owner.ok("end_website_key", { id: made.id });
    expect((await owner.ok("get_workspace")).websites.keys).toEqual([]);
  });

  it("pause websites and let them go on", async () => {
    expect(await owner.card("pause_websites", { paused: true })).toMatchObject({
      public: true,
      fields: [{ label: "Paused", before: "No", after: "Yes" }],
    });
    await owner.ok("pause_websites", { paused: true });
    expect(await websiteAccessPaused(fx.auth.db)).toBe(true);
    await owner.ok("pause_websites", { paused: false });
    expect(await websiteAccessPaused(fx.auth.db)).toBe(false);
  });

  it("choose the model for pictures", async () => {
    await owner.ok("set_picture_model", { service: "openai", model: "mock-image" });
    expect((await owner.ok("get_workspace")).pictureModels.openai).toBe("mock-image");
    expect((await refusal(owner, "set_picture_model", { service: "openai", model: "a b" })).status).toBe(422);
  });
});

describe("a member's own settings, for the assistant", () => {
  it("change the name and the theme of the person who asks, whatever their role", async () => {
    const viewer = await fx.assistant("viewer");
    expect(await viewer.card("set_my_theme", { theme: "dark" })).toMatchObject({
      fields: [{ label: "Theme", before: "As your device", after: "Dark" }],
    });
    expect(await viewer.ok("set_my_theme", { theme: "dark" })).toMatchObject({ theme: "dark" });
    expect((await viewer.ok("get_my_account")).theme).toBe("dark");
    expect((await writer.ok("get_my_account")).theme).toBe("system");

    // Tasks stand there once somebody wants them.
    expect((await viewer.ok("get_my_account")).calendar).toEqual({ tableRows: true, tasks: false });
    expect(await viewer.card("set_my_calendar", { tableRows: false, tasks: true })).toMatchObject({
      link: "/calendar",
      fields: [
        { label: "Rows of tables in the Calendar", before: "On", after: "Off" },
        { label: "Tasks in the Calendar", before: "Off", after: "On" },
      ],
    });
    expect((await viewer.ok("set_my_calendar", { tableRows: false })).message).toBe(
      "Your Calendar shows only posts.",
    );
    expect((await viewer.ok("set_my_calendar", { tasks: true })).message).toBe(
      "Your Calendar shows posts, and also tasks.",
    );
    expect((await viewer.ok("get_my_account")).calendar).toEqual({ tableRows: false, tasks: true });
    expect((await writer.ok("get_my_account")).calendar).toEqual({ tableRows: true, tasks: false });
    expect((await viewer.ok("set_my_name", { name: "Vera" })).message).toBe("Your name is Vera.");

    expect(await viewer.card("set_my_bio", { bio: "Runs the shop." })).toMatchObject({
      fields: [{ label: "About you", before: "", after: "Runs the shop." }],
    });
    await viewer.ok("set_my_bio", { bio: "Runs the shop." });
    expect((await viewer.ok("get_my_account")).bio).toBe("Runs the shop.");
    expect((await writer.ok("get_my_account")).bio).toBe("");
    expect((await refusal(viewer, "set_my_bio", { bio: "vera@example.com" })).status).toBe(400);
  });

  it("sign the person out elsewhere and never where they are", async () => {
    const memberId = writer.session.memberId;
    const [here, phone, office] = await Promise.all(
      ["Mozilla/5.0 (Macintosh)", "Mozilla/5.0 (iPhone)", "Mozilla/5.0 (Windows)"].map((userAgent) =>
        createSession(fx.auth.deps, { memberId, userAgent }),
      ),
    );
    const stranger = await createSession(fx.auth.deps, { memberId: fx.auth.ownerId });
    const mine = await fx.assistant(writer.session, { sessionId: here!.session.id });
    // A sign-in of somebody else is not there for this member.
    expect((await refusal(mine, "sign_out_elsewhere", { sessionId: stranger.session.id })).status).toBe(404);
    const { signedIn } = await mine.ok("get_my_account");
    expect(signedIn.filter((s: { here: boolean }) => s.here).map((s: { id: string }) => s.id)).toEqual([
      here!.session.id,
    ]);
    expect((await refusal(mine, "sign_out_elsewhere", { sessionId: here!.session.id })).status).toBe(409);
    await mine.ok("sign_out_elsewhere", { sessionId: phone!.session.id });
    expect(await lookupSession(fx.auth.deps, phone!.token)).toBeNull();
    expect((await mine.ok("sign_out_elsewhere")).message).toBe("Signed out on 1 other device.");
    expect(await lookupSession(fx.auth.deps, office!.token)).toBeNull();
    expect(await lookupSession(fx.auth.deps, here!.token)).not.toBeNull();
    expect(await lookupSession(fx.auth.deps, stranger.token)).not.toBeNull();
    // Without knowing where the person sits it would sign them out here too.
    expect((await refusal(writer, "sign_out_elsewhere")).status).toBe(409);
  });

  it("list the person's notices and mark them as read", async () => {
    for (const [memberId, message] of [
      [writer.session.memberId, "Your post was approved"],
      [fx.auth.ownerId, "Somebody registered"],
    ] as const)
      await notify(fx.auth.db, { memberId, kind: "review", message, link: "/posts" });
    const { items, unread } = await writer.ok("list_my_notices");
    expect(items).toMatchObject([{ text: "Your post was approved", read: false }]);
    expect(unread).toBe(1);
    await writer.ok("mark_notices_read", {});
    expect((await writer.ok("list_my_notices")).unread).toBe(0);
    expect((await owner.ok("list_my_notices")).unread).toBe(1);
  });

  it("say that somebody without a key of their own has none to choose", async () => {
    expect(await refusal(writer, "choose_my_ai", { service: "openai" })).toEqual({
      status: 409,
      message: expect.stringContaining("no key of your own"),
    });
    expect((await refusal(writer, "remove_my_ai_key", { service: "openai" })).status).toBe(404);
  });
});

describe("connections of other programs, for the assistant", () => {
  const input = { name: "Claude", scopes: ["read", "write"], days: null, apps: null };

  it("are made for the person, changed and ended, and their address stays on the page", async () => {
    expect(await writer.card("create_my_connection", input)).toMatchObject({
      access: true,
      fields: [
        { label: "Name", before: null, after: "Claude" },
        { label: "May do", before: null, after: "Read, Write drafts" },
        { label: "Works for", before: null, after: "No end date" },
        { label: "Apps", before: null, after: "Every app" },
      ],
    });
    const made = await writer.ok("create_my_connection", input);
    const [id] = made.ids as [string];
    expect(JSON.stringify(made)).not.toMatch(/\/mcp\//);
    const change = { id, paused: true, scopes: ["read"] };
    expect(await writer.card("change_connection", change)).toMatchObject({
      item: `Claude (${writer.session.member.name})`,
      fields: [
        { label: "May do", before: "Read, Write drafts", after: "Read" },
        { label: "Paused", before: "No", after: "Yes" },
      ],
    });
    await writer.ok("change_connection", change);
    const [listed] = (await writer.ok("list_connections")).connections;
    expect(listed).toMatchObject({ id, state: "paused", scopes: ["read"] });
    expect(Object.keys(listed)).not.toContain("address");
    // Somebody else's connection is not there for a member who does not manage them.
    const other = await fx.assistant("editor");
    expect((await other.ok("list_connections")).connections).toEqual([]);
    expect((await refusal(other, "end_connection", { id })).status).toBe(404);
    await writer.ok("end_connection", { id });
    expect((await writer.ok("list_connections")).connections).toEqual([]);
  });

  it("are made for others only by somebody who manages them", async () => {
    const members = [writer.session.memberId];
    expect((await refusal(writer, "create_member_connections", { members, ...input })).status).toBe(403);
    const { ids } = await owner.ok("create_member_connections", { members, ...input });
    expect(ids).toHaveLength(1);
    expect((await writer.ok("list_connections")).connections).toMatchObject([{ id: ids[0] }]);
    await owner.ok("end_connection", { id: ids[0] });
  });

  it("end an access token by its ID, without showing it", async () => {
    const { token } = await fx.token({ role: "editor" });
    const { accessTokens } = await owner.ok("list_connections");
    const mine = accessTokens.find((t: { lastFour: string }) => t.lastFour === token.slice(-4));
    expect(JSON.stringify(accessTokens)).not.toContain(token);
    await owner.ok("end_access_token", { id: mine.id });
    await expect(fx.callerOf(token)).rejects.toThrow("does not work");
  });
});
