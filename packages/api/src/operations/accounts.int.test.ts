import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { socialAccounts, socialPosts } from "@studio/core/db/schema";
import { getAccountView } from "@studio/networks/accounts/accounts";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let owner: string;
let keeper: string;
let writer: string;
let viewer: string;
let gridora: string;
beforeAll(async () => {
  fx = await createStudioFixture();
  owner = (await fx.token()).token;
  keeper = (await fx.token({ role: "social_manager", scopes: ["read", "write"] })).token;
  writer = (await fx.token({ role: "writer" })).token;
  viewer = (await fx.token({ role: "viewer" })).token;
  gridora = (await fx.token({ role: "social_manager", memberApps: ["gridora"] })).token;
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.settings({ publishing: true });
  fx.auth.clock.now = new Date("2027-01-10T10:00:00.000Z");
});

const view = (id: string) => getAccountView(fx.deps, null, id);
const refused = async (token: string, name: string, input: unknown) => {
  const result = await fx.call(token, name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { status: result.status, code: result.error.code, scope: result.scope };
};

describe("social accounts for tools", () => {
  it("lists accounts with state, posting times and queue, and never anything of a token", async () => {
    const x = await fx.connect("x");
    const { id } = await fx.ok(owner, "create_social_post", { text: "Hello", accountIds: [x] });
    await fx.ok(owner, "queue_social_post", { id, at: "2027-01-11T09:00" });
    const list = await fx.ok(writer, "list_social_accounts");
    const account = (await view(x))!;
    expect(list.items).toEqual([
      {
        id: x,
        network: "x",
        name: account.name,
        handle: account.handle,
        status: "connected",
        apps: ["gridora"],
        company: false,
        queuePaused: false,
        postingTimes: ["09:00", "12:30", "17:00"],
        usesDefaultTimes: true,
        queueLength: 1,
        nextPosts: [{ id, status: "queued", at: "2027-01-11T08:00:00.000Z" }],
      },
    ]);
    expect(JSON.stringify(list)).not.toMatch(/token|credential|secret|expires/i);
  });

  it("saves posting times and goes back to the default ones", async () => {
    const x = await fx.connect("x");
    const set = await fx.ok(keeper, "set_posting_times", { id: x, postingTimes: ["18:00", "08:15"] });
    expect(set.postingTimes).toEqual(["08:15", "18:00"]);
    expect((await view(x))!.slots).toEqual(["08:15", "18:00"]);
    expect(await refused(keeper, "set_posting_times", { id: x, postingTimes: ["25:00"] })).toMatchObject({
      status: 400,
      code: "bad_slots",
    });
    const back = await fx.ok(keeper, "set_posting_times", { id: x, postingTimes: null });
    expect(back.postingTimes).toEqual(["09:00", "12:30", "17:00"]);
    expect((await view(x))!.slots).toBeNull();
  });

  it("pauses with the write scope and resumes only with publish", async () => {
    const x = await fx.connect("x");
    expect(await fx.ok(keeper, "pause_account_queue", { id: x })).toMatchObject({ queuePaused: true });
    expect(await refused(keeper, "resume_account_queue", { id: x })).toMatchObject({
      status: 403,
      code: "insufficient_scope",
      scope: "publish",
    });
    await fx.settings({ publishing: false });
    expect(await refused(owner, "resume_account_queue", { id: x })).toMatchObject({ code: "publishing_off" });
    expect((await view(x))!.queuePaused).toBe(true);
    await fx.settings({ publishing: true });
    expect(await fx.ok(owner, "resume_account_queue", { id: x })).toMatchObject({ queuePaused: false });
    expect((await view(x))!.queuePaused).toBe(false);
  });

  it("shows a member limited to one app only its accounts and only that app's name", async () => {
    const shared = await fx.connect("x", ["gridora", "stackly"]);
    const other = await fx.connect("linkedin", ["stackly"]);
    const list = await fx.ok(gridora, "list_social_accounts");
    expect(list.items).toMatchObject([{ id: shared, apps: ["gridora"] }]);
    expect(JSON.stringify(list)).not.toContain("stackly");
    expect(await refused(gridora, "list_social_accounts", { app: "stackly" })).toMatchObject({ status: 404 });
    for (const [name, input] of [
      ["pause_account_queue", { id: other }],
      ["resume_account_queue", { id: other }],
      ["set_posting_times", { id: other, postingTimes: null }],
    ] as const)
      expect(await refused(gridora, name, input)).toMatchObject({ status: 404, code: "not_found" });
    expect((await view(other))!.queuePaused).toBe(false);
  });

  it("lets the assistant link an account to other apps and disconnect it", async () => {
    const id = await fx.connect("x", ["gridora"]);
    const mine = await fx.assistant("social_manager");
    const links = { id, apps: ["gridora", "stackly"], company: true };
    const card = await mine.card("link_social_account", links);
    expect(card.fields).toEqual([
      { label: "Apps", before: "Gridora", after: "Gridora, Stackly" },
      { label: "Account of the company", before: "No", after: "Yes" },
    ]);
    await mine.ok("link_social_account", links);
    expect(await view(id)).toMatchObject({ apps: ["gridora", "stackly"], company: true });
    const nothing = await mine.call("link_social_account", { id, apps: [], company: false });
    expect(nothing).toMatchObject({ ok: false, status: 422 });
    const other = await fx.assistant("writer");
    expect(await other.call("disconnect_social_account", { id })).toMatchObject({ ok: false, status: 403 });
    expect(await mine.card("disconnect_social_account", { id })).toMatchObject({ destructive: true });
    await mine.ok("disconnect_social_account", { id });
    expect((await fx.ok(owner, "list_social_accounts")).items).toEqual([]);
  });

  it("refuses roles without the permission", async () => {
    const x = await fx.connect("x");
    expect(await refused(viewer, "list_social_accounts", {})).toMatchObject({ code: "forbidden" });
    for (const name of ["pause_account_queue", "resume_account_queue"])
      expect(await refused(writer, name, { id: x })).toMatchObject({ status: 403, code: "forbidden" });
    expect(await refused(writer, "set_posting_times", { id: x, postingTimes: null })).toMatchObject({
      code: "forbidden",
    });
  });
});
