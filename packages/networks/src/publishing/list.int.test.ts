import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  members,
  metricSnapshots,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { listSocialAuthors, listSocialPage } from "./list";
import { createPublishFixture, type PublishFixture } from "./testing";

let fx: PublishFixture;
const NOW = new Date("2027-01-10T09:00:00.000Z");
const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000);

beforeAll(async () => {
  fx = await createPublishFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  fx.auth.clock.now = NOW;
});

type Post = typeof socialPosts.$inferInsert;
type Delivery = Omit<typeof socialDeliveries.$inferInsert, "socialPostId">;

async function post(mainText: string, over: Partial<Post> = {}, deliveries: Delivery[] = []) {
  const [row] = await fx.auth.db
    .insert(socialPosts)
    .values({ mainText, authorName: "Owner", updatedAt: NOW, ...over })
    .returning({ id: socialPosts.id });
  const ids: string[] = [];
  for (const d of deliveries) {
    const [made] = await fx.auth.db
      .insert(socialDeliveries)
      .values({ ...d, socialPostId: row!.id })
      .returning({ id: socialDeliveries.id });
    ids.push(made!.id);
  }
  return { id: row!.id, deliveries: ids };
}

const list = (options: Parameters<typeof listSocialPage>[2] = {}, session = fx.ownerGuard) =>
  listSocialPage(fx.publish, session, options);
const texts = async (...args: Parameters<typeof list>) => (await list(...args)).items.map((i) => i.text);

describe("the list of social posts", () => {
  it("sorts every state into a tab and counts each tab", async () => {
    const x = await fx.connect("x");
    const to = (status: Delivery["status"]) => [{ accountId: x, status }];
    await post("draft", { status: "draft" });
    await post("waiting", { status: "waiting_approval" }, to("pending"));
    await post("queued", { status: "queued", scheduledAt: hours(2) }, to("pending"));
    await post("sending", { status: "publishing", scheduledAt: NOW }, to("sending"));
    await post("out", { status: "published", scheduledAt: hours(-2) }, to("published"));
    await post("half", { status: "partly_failed", scheduledAt: hours(-3) }, to("failed"));
    await post("failed", { status: "failed", scheduledAt: hours(-4) }, to("failed"));
    await post("missed", { status: "missed", scheduledAt: hours(-5) }, to("missed"));

    const all = await list();
    expect(all.total).toBe(8);
    expect(all.counts).toEqual({ draft: 1, waiting: 1, scheduled: 2, published: 1, failed: 3 });
    expect(await texts({ tab: "scheduled" })).toEqual(["sending", "queued"]);
    expect(await texts({ tab: "failed" })).toEqual(["half", "failed", "missed"]);
    const drafts = await list({ tab: "draft" });
    expect(drafts.total).toBe(1);
    expect(drafts.counts).toEqual(all.counts);
  });

  it("says for each account whether the post went out, where to see it and why it failed", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    const { id } = await post("Release notes", { status: "partly_failed", scheduledAt: hours(-2) }, [
      { accountId: x, status: "published", publishedAt: hours(-1), remoteUrl: "https://x.example.com/1" },
      { accountId: li, status: "failed", lastError: "LinkedIn refused the picture" },
    ]);
    const [item] = (await list()).items;
    expect(item).toMatchObject({ id, status: "partly_failed", at: hours(-2) });
    expect(item!.deliveries).toEqual([
      expect.objectContaining({ network: "x", status: "published", url: "https://x.example.com/1" }),
      expect.objectContaining({
        network: "linkedin",
        status: "failed",
        error: "LinkedIn refused the picture",
      }),
    ]);
  });

  it("dates a published post by when it went out, a scheduled one by when it is due, and a draft not at all", async () => {
    const x = await fx.connect("x");
    await post("out", { status: "published", scheduledAt: hours(-5) }, [
      { accountId: x, status: "published", publishedAt: hours(-4) },
    ]);
    await post("due", { status: "queued", scheduledAt: hours(3) }, [{ accountId: x }]);
    await post("draft");
    const at = Object.fromEntries((await list()).items.map((i) => [i.text, i.at]));
    expect(at).toEqual({ out: hours(-4), due: hours(3), draft: null });
  });

  it("puts what is next first in Scheduled, the latest first in Published, and the last change first in All", async () => {
    const x = await fx.connect("x");
    const due = (n: number) => ({ status: "queued" as const, scheduledAt: hours(n), updatedAt: hours(-n) });
    await post("later", due(9), [{ accountId: x }]);
    await post("sooner", due(1), [{ accountId: x }]);
    for (const n of [-8, -2])
      await post(`out ${n}`, { status: "published", scheduledAt: hours(n), updatedAt: hours(n - 20) }, [
        { accountId: x, status: "published", publishedAt: hours(n) },
      ]);
    expect(await texts({ tab: "scheduled" })).toEqual(["sooner", "later"]);
    expect(await texts({ tab: "published" })).toEqual(["out -2", "out -8"]);
    expect(await texts()).toEqual(["sooner", "later", "out -2", "out -8"]);
    expect(await texts({ sort: "date", dir: "asc" })).toEqual(["out -8", "out -2", "sooner", "later"]);
  });

  it("gives one page and the number of all that match", async () => {
    for (let n = 0; n < 5; n++) await post(`draft ${n}`, { updatedAt: hours(-n) });
    const page = await list({ limit: 2, offset: 2 });
    expect(page.items.map((i) => i.text)).toEqual(["draft 2", "draft 3"]);
    expect(page.total).toBe(5);
  });
});

describe("the filters", () => {
  it("finds words in the text and in the version of one network, and takes % as a letter", async () => {
    await post("Invoices in one click");
    await post("Short", { variants: { linkedin: { text: "The long story of invoices" } } });
    await post("Save 20% today");
    expect((await texts({ search: "invoices" })).sort()).toEqual(["Invoices in one click", "Short"]);
    expect(await texts({ search: "0%" })).toEqual(["Save 20% today"]);
    expect(await texts({ search: "%invoices%" })).toEqual([]);
  });

  it("shows the text of a network's version when there is no main text", async () => {
    await post("", { variants: { x: { text: "Only for X" } } });
    expect(await texts()).toEqual(["Only for X"]);
  });

  it("filters by app and network; a post without an account belongs to no app and is never hidden by one", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const li = await fx.connect("linkedin", ["stackly"]);
    await post("gridora on x", { status: "queued", scheduledAt: hours(1) }, [{ accountId: x }]);
    await post("stackly on linkedin", { status: "queued", scheduledAt: hours(1) }, [{ accountId: li }]);
    await post("no account yet");
    expect((await texts({ app: "gridora" })).sort()).toEqual(["gridora on x", "no account yet"]);
    expect(await texts({ network: "linkedin" })).toEqual(["stackly on linkedin"]);
    expect((await list({ app: "gridora" })).counts).toMatchObject({ draft: 1, scheduled: 1 });
  });

  it("filters by author, also for older posts that stored no name", async () => {
    await fx.auth.db.update(members).set({ name: "" });
    await post("old one", { authorId: fx.auth.ownerId, authorName: "" });
    await post("by Ana", { authorName: "Ana" });
    expect(await listSocialAuthors(fx.publish, fx.ownerGuard)).toEqual(["Ana", "owner@example.com"]);
    expect(await texts({ author: "owner@example.com" })).toEqual(["old one"]);
  });
});

describe("what a member may see and do", () => {
  it("leaves out posts that touch an account of another app, and other people's drafts without an account", async () => {
    const x = await fx.connect("x", ["gridora"]);
    const li = await fx.connect("linkedin", ["stackly"]);
    const writer = await fx.memberWithRole("list-writer@example.com", "writer", ["gridora"]);
    await post("mine to see", { status: "queued", scheduledAt: hours(1) }, [{ accountId: x }]);
    await post("touches stackly", { status: "queued", scheduledAt: hours(1) }, [
      { accountId: x },
      { accountId: li },
    ]);
    await post("their draft", { authorId: fx.auth.ownerId });
    await post("my draft", { authorId: writer.memberId, authorName: "list-writer" });
    const seen = await list({}, writer);
    expect(seen.items.map((i) => i.text).sort()).toEqual(["mine to see", "my draft"]);
    expect(seen.total).toBe(2);
    expect(await listSocialAuthors(fx.publish, writer)).toEqual(["list-writer", "Owner"]);
  });

  it("offers only the actions the server would accept", async () => {
    const x = await fx.connect("x");
    const writer = await fx.memberWithRole("may-writer@example.com", "writer");
    const mine = { authorId: writer.memberId };
    await post("draft");
    await post("queued", { ...mine, status: "queued", scheduledAt: hours(1) }, [{ accountId: x }]);
    await post("my waiting", { ...mine, status: "waiting_approval" }, [{ accountId: x }]);
    await post("their waiting", { status: "waiting_approval" }, [{ accountId: x }]);
    await post("failed", { status: "failed" }, [{ accountId: x, status: "failed" }]);
    await post("out", { status: "published" }, [{ accountId: x, status: "published" }]);
    const can = async (session: typeof fx.ownerGuard) =>
      Object.fromEntries((await list({}, session)).items.map((i) => [i.text, i.can]));
    expect(await can(fx.ownerGuard)).toEqual({
      draft: ["delete"],
      queued: ["reschedule", "publish", "edit"],
      "my waiting": ["reschedule", "edit"],
      "their waiting": ["reschedule", "edit"],
      failed: ["retry"],
      out: [],
    });
    expect(await can(writer)).toEqual({
      draft: ["delete"],
      queued: ["edit"],
      "my waiting": ["reschedule", "edit"],
      "their waiting": [],
      failed: [],
      out: [],
    });
  });

  it("adds up the reactions from the latest reading, and only for members who may see numbers", async () => {
    const x = await fx.connect("x");
    const { deliveries } = await post("out", { status: "published" }, [
      { accountId: x, status: "published", publishedAt: hours(-30) },
    ]);
    for (const [window, likes] of [
      ["1h", 2],
      ["24h", 7],
    ] as const)
      await fx.auth.db.insert(metricSnapshots).values({
        deliveryId: deliveries[0]!,
        window,
        metrics: { values: { like_count: likes, reply_count: 1, impression_count: 90 } },
        takenAt: NOW,
      });
    await post("no reading yet", { status: "published" }, [{ accountId: x, status: "published" }]);
    const reactions = async (session: typeof fx.ownerGuard) =>
      Object.fromEntries((await list({}, session)).items.map((i) => [i.text, i.reactions]));
    expect(await reactions(fx.ownerGuard)).toEqual({ out: 8, "no reading yet": null });
    const blind = {
      ...fx.ownerGuard,
      role: { ...fx.ownerGuard.role, permissions: ["social.draft" as const] },
    };
    expect(await reactions(blind)).toEqual({ out: null, "no reading yet": null });
  });
});
