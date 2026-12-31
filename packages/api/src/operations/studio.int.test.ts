import { queryActivity } from "@studio/core/activity/query";
import { record } from "@studio/core/activity/record";
import { apps, ideas, posts, settings, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { createIdea } from "@studio/core/plan/ideas";
import { POST_STORAGE_KEY, storeStorage } from "@studio/core/site/storage";
import { attentionList } from "@studio/networks/analytics/attention";
import { publishingNumbers } from "@studio/networks/analytics/numbers";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let owner = "";
let viewer = "";
let writer = "";
let onlyStackly = "";

beforeAll(async () => {
  fx = await createStudioFixture();
  owner = (await fx.token()).token;
  viewer = (await fx.token({ role: "viewer" })).token;
  writer = (await fx.token({ role: "writer" })).token;
  onlyStackly = (await fx.token({ role: "admin", memberApps: ["stackly"] })).token;
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(posts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.update(apps).set({ blogEnabled: true, socialEnabled: true, inSite: true });
  await fx.settings({ publishing: true, readOnly: false });
});

const refused = (status: number, code: string) => ({ ok: false, status, error: { code } });
async function blog(appSlug: string, title: string, over: Partial<typeof posts.$inferInsert> = {}) {
  const [row] = await fx.auth.db
    .insert(posts)
    .values({
      appSlug,
      slug: title.toLowerCase().replace(/\W+/g, "-"),
      title,
      date: "2027-01-10",
      authorId: fx.auth.ownerId,
      authorName: "Owner",
      ...over,
    })
    .returning();
  return row!;
}
const log = (appSlug: string | null, targetLabel: string) =>
  record(fx.auth.db, {
    memberId: fx.auth.ownerId,
    actorEmail: "owner@example.com",
    actorName: "Owner",
    ip: null,
    action: "post.created",
    targetType: "post",
    targetId: null,
    targetLabel,
    appSlug,
  });

describe("studio_info", () => {
  it("says who calls, what the tool may do and which apps it reaches", async () => {
    const { token } = await fx.token({ role: "editor", tokenApps: ["gridora"], scopes: ["read", "write"] });
    await fx.settings({ publishing: false });
    const info = await fx.ok(token, "studio_info");
    expect(info).toMatchObject({
      member: { role: "Editor" },
      tool: { name: "editor tool", scopes: ["read", "write"], notAllowed: ["publish", "docs"] },
      settings: { access: "everyone", readOnly: false, publishing: false },
      apps: [{ slug: "gridora", name: "Gridora", blog: true, social: true }],
      timeZone: "Europe/Berlin",
      studioUrl: fx.studio.appUrl,
    });
    expect(JSON.stringify(info)).not.toMatch(/stackly/i);
    expect((await fx.ok(viewer, "studio_info")).apps).toHaveLength(2);
    // The words for the member, because no tool can give itself more.
    expect((info.tool as { howToAllow: string }).howToAllow).toMatch(/API, Scripts.*"Publish" or "Docs"/);
    const all = await fx.token({ role: "editor", scopes: ["read", "write", "publish", "docs"] });
    expect((await fx.ok(all.token, "studio_info")).tool).toMatchObject({ notAllowed: [], howToAllow: null });
  });
});

describe("needs_attention", () => {
  it("lists the same items as Home, also for a tool that may only read", async () => {
    const waiting = await blog("gridora", "Waiting", { status: "in_review" });
    await blog("stackly", "Broken", { status: "failed", lastError: "GitHub did not answer." });
    const { session: full } = await fx.callerOf(owner);
    const home = await attentionList(fx.publish, full, { zone: "Europe/Berlin" });
    expect(home.items.length).toBeGreaterThanOrEqual(2);
    const reader = (await fx.token({ scopes: ["read"] })).token;
    for (const token of [owner, reader]) {
      const { items } = await fx.ok(token, "needs_attention");
      expect(items.map((i: { id: string; kind: string }) => [i.kind, i.id])).toEqual(
        home.items.map((i) => [i.kind, i.id]),
      );
      expect(items).toContainEqual(
        expect.objectContaining({
          kind: "approval",
          id: waiting.id,
          link: `${fx.studio.appUrl}/posts/${waiting.id}`,
        }),
      );
    }
    const scoped = await fx.ok(onlyStackly, "needs_attention");
    expect(scoped.items.map((i: { title: string }) => i.title)).toEqual(["Broken"]);
    expect(JSON.stringify(scoped)).not.toMatch(/gridora|waiting/i);
    expect((await fx.ok(viewer, "needs_attention")).items).not.toContainEqual(
      expect.objectContaining({ kind: "approval" }),
    );
  });
});

describe("get_numbers", () => {
  it("gives the service's numbers, for one app or all", async () => {
    await blog("gridora", "Planned", { status: "scheduled", scheduledAt: new Date("2027-01-12T09:00:00Z") });
    await blog("stackly", "Failed", { status: "failed", lastError: "No answer" });
    const { session } = await fx.callerOf(owner);
    const service = await publishingNumbers(fx.publish, session, { days: 7, app: null });
    const all = await fx.ok(owner, "get_numbers", { days: 7 });
    expect(all).toMatchObject({
      from: service.from.toISOString(),
      current: service.current,
      previous: service.previous,
      byApp: service.byApp,
      byNetwork: service.byNetwork,
    });
    expect((await fx.ok(owner, "get_numbers", { days: "7", app: "gridora" })).byApp).toEqual(
      (await publishingNumbers(fx.publish, session, { days: 7, app: "gridora" })).byApp,
    );
    expect(JSON.stringify(await fx.ok(onlyStackly, "get_numbers"))).not.toMatch(/gridora/i);
    expect(await fx.call(onlyStackly, "get_numbers", { app: "gridora" })).toEqual(
      await fx.call(onlyStackly, "get_numbers", { app: "no-such-app" }),
    );
    expect(await fx.call(onlyStackly, "get_numbers", { app: "gridora" })).toMatchObject(
      refused(404, "not_found"),
    );
    expect(await fx.call(writer, "get_numbers")).toMatchObject(refused(403, "forbidden"));
    expect(await fx.call(owner, "get_numbers", { days: 8 })).toMatchObject({
      ...refused(400, "invalid_input"),
      error: { problems: [{ field: "days" }] },
    });
  });
});

describe("list_activity", () => {
  it("pages through the log without missing or repeating an entry, in the member's apps only", async () => {
    for (let i = 0; i < 5; i++) await log("gridora", `Entry ${i}`);
    await log("stackly", "Theirs");
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await fx.ok(owner, "list_activity", {
        limit: 2,
        app: "gridora",
        action: "post.created",
        ...(cursor ? { cursor } : {}),
      });
      if (!cursor) await log("gridora", "Added meanwhile");
      seen.push(...page.entries.map((e: { target: string }) => e.target));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(["Entry 4", "Entry 3", "Entry 2", "Entry 1", "Entry 0"]);
    const { session } = await fx.callerOf(owner);
    const service = await queryActivity(fx.auth.db, session, {}, null, "Europe/Berlin");
    const all = (await fx.ok(owner, "list_activity")).entries;
    expect(all.map((e: { action: string }) => e.action)).toEqual(service.rows.map((r) => r.action));
    const scoped = await fx.ok(onlyStackly, "list_activity");
    expect(scoped.entries.map((e: { target: string }) => e.target)).toEqual(["Theirs"]);
    expect(JSON.stringify(scoped)).not.toMatch(/gridora/i);
  });

  it("refuses other apps, a wrong cursor or day, and a role without the right", async () => {
    expect(await fx.call(onlyStackly, "list_activity", { app: "gridora" })).toMatchObject(
      refused(404, "not_found"),
    );
    expect(await fx.call(owner, "list_activity", { cursor: "bm9wZQ" })).toMatchObject({
      error: { problems: [{ field: "cursor" }] },
    });
    expect(await fx.call(owner, "list_activity", { from: "2027-02-31" })).toMatchObject({
      ...refused(400, "invalid_input"),
      error: { problems: [{ field: "from" }] },
    });
    expect((await fx.ok(owner, "list_activity", { from: "2030-01-01" })).entries).toEqual([]);
    expect(await fx.call(writer, "list_activity")).toMatchObject(refused(403, "forbidden"));
  });
});

describe("switch_app", () => {
  it("switches one of the two and leaves the other", async () => {
    expect(await fx.ok(owner, "switch_app", { slug: "gridora", blog: false })).toEqual({
      slug: "gridora",
      blog: false,
      social: true,
      authors: false,
    });
    const [row] = await fx.auth.db.select().from(apps).where(eq(apps.slug, "gridora"));
    expect(row).toMatchObject({ blogEnabled: false, socialEnabled: true });
    expect(await fx.ok(owner, "switch_app", { slug: "gridora", authors: true })).toMatchObject({
      blog: false,
      authors: true,
    });
    expect(await fx.call(owner, "switch_app", { slug: "gridora" })).toMatchObject({ ok: false, status: 400 });
    await fx.auth.db.update(apps).set({ inSite: false, blogEnabled: false }).where(eq(apps.slug, "gridora"));
    expect(await fx.call(owner, "switch_app", { slug: "gridora", blog: true })).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it("needs the right, the write scope and an app in reach", async () => {
    const off = { blog: false };
    expect(await fx.call(writer, "switch_app", { slug: "gridora", ...off })).toMatchObject(
      refused(403, "forbidden"),
    );
    const reader = (await fx.token({ scopes: ["read"] })).token;
    expect(await fx.call(reader, "switch_app", { slug: "gridora", ...off })).toMatchObject(
      refused(403, "insufficient_scope"),
    );
    expect(await fx.call(onlyStackly, "switch_app", { slug: "gridora", ...off })).toEqual(
      await fx.call(onlyStackly, "switch_app", { slug: "no-such-app", ...off }),
    );
    expect((await fx.ok(onlyStackly, "switch_app", { slug: "stackly", ...off })).blog).toBe(false);
  });
});

describe("the apps, for the assistant", () => {
  it("are added, renamed and removed while posts are kept in the Studio", async () => {
    const { db } = fx.auth;
    await storeStorage(db, "studio", null);
    const mine = await fx.assistant("owner");
    const added = await mine.ok("add_app", { name: "New Shop" });
    expect(added).toMatchObject({ slug: "new-shop", message: "New Shop is added." });
    expect(await mine.card("rename_app", { slug: "new-shop", name: "Best Shop" })).toMatchObject({
      item: "New Shop",
      fields: [{ label: "Name", before: "New Shop", after: "Best Shop" }],
    });
    await mine.ok("rename_app", { slug: "new-shop", name: "Best Shop" });
    expect(await mine.card("remove_app", { slug: "new-shop" })).toMatchObject({
      item: "Best Shop",
      destructive: true,
    });
    await createIdea(db, mine.session, { text: "For the shop", appSlug: "new-shop" });
    expect(await mine.call("remove_app", { slug: "new-shop" })).toMatchObject({ ok: false, status: 409 });
    await db.delete(ideas);
    await mine.ok("remove_app", { slug: "new-shop" });
    expect(await mine.call("rename_app", { slug: "new-shop", name: "Gone" })).toMatchObject({
      ok: false,
      status: 404,
    });
    await db.delete(settings).where(eq(settings.key, POST_STORAGE_KEY));
  });

  it("need the right, and somebody limited to some apps adds none", async () => {
    const limited = await fx.assistant("admin", { apps: ["stackly"] });
    expect(await limited.call("add_app", { name: "Mine" })).toMatchObject({ ok: false, status: 403 });
    expect(await limited.call("rename_app", { slug: "gridora", name: "Mine" })).toMatchObject({
      ok: false,
      status: 404,
    });
    const other = await fx.assistant("writer");
    expect(await other.call("remove_app", { slug: "gridora" })).toMatchObject(refused(403, "forbidden"));
  });
});

describe("the categories and tags of an app", () => {
  const list = (token: string, slug: string) => fx.ok(token, "list_app_terms", { slug });

  it("are added, listed, renamed and removed", async () => {
    const tag = await fx.ok(owner, "add_app_term", { slug: "gridora", kind: "tag", name: "Discounts" });
    await fx.ok(owner, "add_app_term", { slug: "gridora", kind: "category", name: "Guides" });
    expect((await list(owner, "gridora")).terms).toMatchObject([
      { kind: "category", name: "Guides" },
      { kind: "tag", name: "Discounts" },
    ]);
    expect((await list(owner, "stackly")).terms).toEqual([]);
    const one = { slug: "gridora", id: tag.id };
    expect(await fx.call(owner, "rename_app_term", { ...one, name: "a, b" })).toMatchObject(
      refused(422, "invalid_input"),
    );
    expect(
      await fx.call(owner, "add_app_term", { slug: "gridora", kind: "tag", name: "discounts" }),
    ).toMatchObject(refused(409, "already_exists"));
    expect(await fx.ok(owner, "rename_app_term", { ...one, name: "Sales" })).toMatchObject({ name: "Sales" });
    expect(await fx.ok(owner, "remove_app_term", one)).toMatchObject({ name: "Sales" });
    expect(await fx.call(owner, "remove_app_term", one)).toMatchObject(refused(404, "not_found"));
  });

  it("need the right, the write scope and an app in reach", async () => {
    const tag = { slug: "gridora", kind: "tag", name: "Reach" };
    expect(await fx.call(writer, "list_app_terms", { slug: "gridora" })).toMatchObject(
      refused(403, "forbidden"),
    );
    expect(await fx.call(writer, "add_app_term", tag)).toMatchObject(refused(403, "forbidden"));
    const reader = (await fx.token({ scopes: ["read"] })).token;
    expect(await fx.call(reader, "add_app_term", tag)).toMatchObject(refused(403, "insufficient_scope"));
    expect(await fx.call(onlyStackly, "add_app_term", tag)).toEqual(
      await fx.call(onlyStackly, "add_app_term", { ...tag, slug: "no-such-app" }),
    );
    const { id } = await fx.ok(owner, "add_app_term", tag);
    // Through an app in reach, the ID of another app's tag finds nothing.
    expect(await fx.call(onlyStackly, "remove_app_term", { slug: "stackly", id })).toMatchObject(
      refused(404, "not_found"),
    );
  });
});
