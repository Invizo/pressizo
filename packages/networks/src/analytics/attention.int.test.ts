import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ALERT_KEY } from "@studio/core/backup/alerts";
import { pauseWebsiteAccess } from "@studio/core/website/keys";
import {
  apps,
  posts,
  settings,
  socialAccounts,
  socialPosts,
  websiteKeyCounts,
  websiteKeys,
} from "@studio/core/db/schema";
import { eq } from "drizzle-orm";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { scheduleSocialPost, sendBackSocialPost } from "../publishing/approval";
import { saveSocialPost } from "../publishing/posts";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import { attentionList } from "./attention";

let fx: PublishFixture;
let editor: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let writer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
let viewer: Awaited<ReturnType<PublishFixture["memberWithRole"]>>;
const ZONE = "Europe/Berlin";
const NOW = new Date("2026-12-14T07:00:00.000Z");

beforeAll(async () => {
  fx = await createPublishFixture();
  editor = await fx.memberWithRole("editor@example.com", "editor");
  writer = await fx.memberWithRole("writer@example.com", "writer");
  viewer = await fx.memberWithRole("viewer@example.com", "viewer");
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(posts);
  await fx.auth.db.delete(socialAccounts);
  fx.auth.clock.now = NOW;
});

async function waiting(by: typeof writer, account: string, text: string, at: Date) {
  const saved = await saveSocialPost(fx.publish, by, {
    mainText: text,
    link: null,
    mediaIds: [],
    variants: {},
    accountIds: [account],
  });
  if (!saved.ok) throw new Error(saved.message);
  const q = await scheduleSocialPost(fx.publish, by, saved.id, { at });
  if (!q.ok) throw new Error(q.message);
  return saved.id;
}

async function blog(
  app: string,
  title: string,
  status: "in_review" | "failed" | "hidden" | "scheduled",
  at: Date | null,
  extra = {},
) {
  const [row] = await fx.auth.db
    .insert(posts)
    .values({
      appSlug: app,
      slug: title.toLowerCase().replace(/\W+/g, "-"),
      title,
      status,
      scheduledAt: at,
      date: "2026-12-10",
      authorName: "Writer",
      ...extra,
    })
    .returning({ id: posts.id });
  return row!.id;
}

const list = (session: GuardSession) => attentionList(fx.publish, session, { zone: ZONE });

describe("attention list", () => {
  it("approver's morning: 2 waiting and 1 failed come first, each with a link", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const a = await waiting(writer, x, "First waiting", new Date("2026-12-16T08:00:00.000Z"));
    const b = await waiting(writer, x, "Second waiting", new Date("2026-12-17T08:00:00.000Z"));
    const failed = await blog("gridora", "Broken post", "failed", new Date("2026-12-12T09:00:00.000Z"));
    await blog("gridora", "Due tomorrow", "scheduled", new Date("2026-12-14T20:00:00.000Z"));
    const out = await list(editor);
    expect(out.items.slice(0, 3).map((i) => [i.kind, i.id])).toEqual([
      ["approval", a],
      ["approval", b],
      ["failed", failed],
    ]);
    expect(out.items.every((i) => i.href.startsWith("/"))).toBe(true);
    expect(out.items.map((i) => i.kind)).toContain("due");
    expect(out.items.find((i) => i.kind === "due")!.title).toBe("Due tomorrow");
  });

  it("lists blog posts in review for someone who may publish, not for a writer", async () => {
    await blog("gridora", "In review", "in_review", null);
    expect((await list(editor)).items.map((i) => i.kind)).toEqual(["approval"]);
    expect((await list(writer)).items).toEqual([]);
  });

  it("shows accounts that need reconnecting only to people who manage accounts", async () => {
    const x = await fx.connect("x", ["gridora"]);
    await fx.auth.db
      .update(socialAccounts)
      .set({ status: "reconnect_needed" })
      .where(eq(socialAccounts.id, x));
    expect((await list(fx.ownerGuard)).items.map((i) => i.kind)).toEqual(["reconnect"]);
    expect((await list(editor)).items).toEqual([]);
  });

  it("shows backups that fail, with the reason, only to people who set the workspace up", async () => {
    const alert = { since: "2026-12-13T01:30:00.000Z", problem: "no space left on the disk", mailedAt: null };
    await fx.auth.db.insert(settings).values({ key: ALERT_KEY, value: alert });
    try {
      expect((await list(fx.ownerGuard)).items).toEqual([
        {
          kind: "backup",
          id: "backup",
          title: "Backups fail",
          detail: expect.stringMatching(/^Since .*02:30.*no space left on the disk/),
          href: "/settings/backup/executions",
          at: null,
        },
      ]);
      expect((await list(editor)).items).toEqual([]);
    } finally {
      await fx.auth.db.delete(settings).where(eq(settings.key, ALERT_KEY));
    }
    expect((await list(fx.ownerGuard)).items).toEqual([]);
  });

  it("names website keys that end soon or are over their limit, only to people who manage them", async () => {
    const day = 86_400_000;
    const now = fx.auth.clock.now.getTime();
    const add = async (name: string, ends: number, used: number | null) =>
      (
        await fx.auth.db
          .insert(websiteKeys)
          .values({
            name,
            appSlug: "gridora",
            keyHash: name,
            lastFour: "7Qm2",
            perMinute: 60,
            expiresAt: new Date(now + ends * day),
            createdAt: new Date(now + (ends - 90) * day),
            lastUsedAt: used === null ? null : new Date(now - used * day),
          })
          .returning({ id: websiteKeys.id })
      )[0]!.id;
    const ending = await add("Ends soon", 20, 1);
    await add("Nobody uses it", 20, 40);
    const busy = await add("Over its limit", 300, 0);
    await fx.auth.db
      .insert(websiteKeyCounts)
      .values({ keyId: busy, at: new Date(now - 60_000), answered: 60, refused: 1840 });
    try {
      const { items } = await list(fx.ownerGuard);
      expect(items.map((i) => [i.kind, i.id, i.title, i.href])).toEqual([
        ["website_busy", busy, "Over its limit", "/api-and-mcp/website?app=gridora"],
        ["website_ends", ending, "Ends soon", "/api-and-mcp/website?app=gridora"],
      ]);
      expect(items[0]!.detail).toMatch(/^1,840 requests/);
      expect(items[1]!.detail).toMatch(/works until .*2 Jan|works until .*Jan 2027/);
      expect((await list(editor)).items).toEqual([]);
    } finally {
      await fx.auth.db.delete(websiteKeys);
    }
  });

  it("names the queues somebody paused in one item, only to people who can resume them", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const linkedin = await fx.connect("linkedin", ["gridora"]);
    const pause = (id: string) =>
      fx.auth.db.update(socialAccounts).set({ queuePaused: true }).where(eq(socialAccounts.id, id));
    expect((await list(fx.ownerGuard)).items).toEqual([]);
    await pause(x);
    const one = (await list(fx.ownerGuard)).items;
    expect(one.map((i) => [i.kind, i.id, i.title, i.href])).toEqual([
      ["queue_paused", "queues", "1 queue is paused", "/queue"],
    ]);
    expect(one[0]!.detail).toMatch(/on X\. Posts wait there until it is resumed$/);
    await pause(linkedin);
    const both = (await list(fx.ownerGuard)).items;
    expect(both).toHaveLength(1);
    expect(both[0]!.title).toBe("2 queues are paused");
    expect((await list(viewer)).items).toEqual([]);
    // A lost sign-in is the thing to fix first; the pause of that account is not named beside it.
    await fx.auth.db
      .update(socialAccounts)
      .set({ status: "reconnect_needed" })
      .where(eq(socialAccounts.id, x));
    expect((await list(fx.ownerGuard)).items.map((i) => [i.kind, i.title])).toEqual([
      ["reconnect", expect.any(String)],
      ["queue_paused", "1 queue is paused"],
    ]);
  });

  it("says that website access is paused, when a website has a key", async () => {
    const actor = {
      memberId: fx.ownerGuard.member.id,
      email: "owner@example.com",
      name: "Owner",
      ip: null,
    };
    await pauseWebsiteAccess(fx.auth.db, actor, true);
    try {
      expect((await list(fx.ownerGuard)).items).toEqual([]);
      await fx.auth.db.insert(websiteKeys).values({
        name: "Shop",
        appSlug: "gridora",
        keyHash: "paused-test",
        lastFour: "7Qm2",
        perMinute: 60,
        expiresAt: new Date(fx.auth.clock.now.getTime() + 300 * 86_400_000),
      });
      expect((await list(fx.ownerGuard)).items.map((i) => [i.kind, i.id, i.href])).toEqual([
        ["website_paused", "website", "/api-and-mcp/website"],
      ]);
      expect((await list(editor)).items).toEqual([]);
    } finally {
      await pauseWebsiteAccess(fx.auth.db, actor, false);
      await fx.auth.db.delete(websiteKeys);
    }
  });

  it("shows a post sent back to its author, with the note", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const id = await waiting(writer, x, "Needs work", new Date("2026-12-16T08:00:00.000Z"));
    const sent = await sendBackSocialPost(fx.publish, editor, id, { note: "Shorten it" });
    expect(sent.ok).toBe(true);
    const mine = await list(writer);
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]).toMatchObject({ kind: "sent_back", id, href: `/compose?post=${id}` });
    expect(mine.items[0]!.detail).toContain("Shorten it");
    expect((await list(editor)).items).toEqual([]);
  });

  it("limits items to the member's app scope", async () => {
    await blog("gridora", "Gridora failure", "failed", new Date("2026-12-12T09:00:00.000Z"));
    const scoped = await fx.memberWithRole("scoped@example.com", "editor", ["odoosync"]);
    expect((await list(scoped)).items).toEqual([]);
    expect((await list(editor)).items).toHaveLength(1);
  });

  it("with nothing waiting says so and returns what is due next", async () => {
    await blog("gridora", "Next week", "scheduled", new Date("2026-12-18T09:00:00.000Z"));
    const out = await list(editor);
    expect(out.items).toEqual([]);
    expect(out.next.map((n) => n.title)).toEqual(["Next week"]);
    const empty = await list(viewer);
    expect(empty.items).toEqual([]);
  });
});
