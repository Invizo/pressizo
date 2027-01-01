import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  notifications,
  rateLimitCounters,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "@studio/core/db/schema";
import { deliverOne, dueDeliveryIds } from "@studio/networks/publishing/deliver";
import { loadVisiblePost } from "@studio/networks/publishing/posts";
import { sharedPost, sharePost } from "@studio/networks/publishing/share";
import { deliveryById, firstDelivery, postById } from "@studio/networks/publishing/testing";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let owner: string;
let drafter: string;
let writer: string;
let editor: string;
let viewer: string;
let gridora: string;
let gridoraWriter: string;
beforeAll(async () => {
  fx = await createStudioFixture();
  owner = (await fx.token()).token;
  drafter = (await fx.token({ scopes: ["read", "write"] })).token;
  writer = (await fx.token({ role: "writer" })).token;
  editor = (await fx.token({ role: "editor" })).token;
  viewer = (await fx.token({ role: "viewer" })).token;
  gridora = (await fx.token({ role: "social_manager", memberApps: ["gridora"] })).token;
  gridoraWriter = (await fx.token({ role: "writer", memberApps: ["gridora"] })).token;
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  await fx.auth.db.delete(notifications);
  await fx.auth.db.delete(rateLimitCounters);
  await fx.settings({ publishing: true });
  fx.auth.clock.now = new Date("2027-01-10T10:00:00.000Z");
});

const TOMORROW = "2027-01-11T09:00";
const TOMORROW_UTC = "2027-01-11T08:00:00.000Z";
const tick = (minutes = 1) => {
  fx.auth.clock.now = new Date(fx.auth.clock.now.getTime() + minutes * 60_000);
};
const draft = async (token: string, accountIds: string[], text = "New release is out") =>
  (await fx.ok(token, "create_social_post", { text, accountIds })).id as string;
const refused = async (token: string, name: string, input: unknown) => {
  const result = await fx.call(token, name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { ...result, code: result.error.code };
};

describe("social posts for tools", () => {
  it("creates, lists, reads and changes a draft the way the Studio stores it", async () => {
    const x = await fx.connect("x");
    const photo = await fx.addMedia();
    const made = await fx.ok(owner, "create_social_post", {
      text: "New release is out",
      accountIds: [x],
      link: "https://example.com/news",
      fileIds: [photo.id],
      versions: { x: { text: "Out now" } },
      firstComment: "The full list is on our site.",
      shortLinks: true,
    });
    expect(made).toMatchObject({ status: "draft", scheduledAt: null, problems: [] });
    expect(JSON.stringify(made)).not.toContain("New release");
    const stored = (await loadVisiblePost(fx.publish, fx.ownerGuard, made.id))!;
    expect(stored.post).toMatchObject({
      mainText: "New release is out",
      link: "https://example.com/news",
      mediaIds: [photo.id],
      variants: { x: { text: "Out now" } },
    });

    const read = await fx.ok(owner, "read_social_post", { id: made.id });
    expect(read).toMatchObject({
      text: stored.post.mainText,
      versions: stored.post.variants,
      files: [{ id: photo.id, name: "photo.jpg" }],
      accounts: [{ id: x, network: "x", status: "pending", firstComment: null, clicks: null }],
      firstComment: "The full list is on our site.",
      shortLinks: true,
      revision: made.revision,
    });

    tick();
    const changed = await fx.ok(owner, "update_social_post", {
      id: made.id,
      revision: read.revision,
      text: "It is out",
    });
    expect(changed.revision).not.toBe(read.revision);
    expect((await postById(fx, made.id)).mainText).toBe("It is out");
    expect(await postById(fx, made.id)).toMatchObject({
      link: "https://example.com/news",
      firstComment: "The full list is on our site.",
      shortLinks: true,
    });

    tick();
    const second = await draft(owner, []);
    const first = await fx.ok(owner, "list_social_posts", { limit: 1 });
    expect(first.items.map((i: { id: string }) => i.id)).toEqual([second]);
    const rest = await fx.ok(owner, "list_social_posts", { limit: 1, cursor: first.nextCursor });
    expect(rest.items.map((i: { id: string }) => i.id)).toEqual([made.id]);
    expect(rest.nextCursor).toBeNull();
  });

  it("lists for each account whether a post went out and where it is, and filters by network and words", async () => {
    const x = await fx.connect("x");
    const out = await draft(owner, [x], "Invoices are faster now");
    await draft(owner, [], "A thought about invoices");
    await fx.auth.db.update(socialPosts).set({ status: "published" }).where(eq(socialPosts.id, out));
    await fx.auth.db
      .update(socialDeliveries)
      .set({ status: "published", remoteUrl: "https://x.example.com/1", publishedAt: new Date(TOMORROW_UTC) })
      .where(eq(socialDeliveries.socialPostId, out));
    const onX = await fx.ok(owner, "list_social_posts", { network: "x" });
    expect(onX.items).toMatchObject([
      {
        id: out,
        status: "published",
        accounts: [
          { network: "x", status: "published", url: "https://x.example.com/1", publishedAt: TOMORROW_UTC },
        ],
      },
    ]);
    expect((await fx.ok(owner, "list_social_posts", { search: "INVOICES" })).items).toHaveLength(2);
    expect((await fx.ok(owner, "list_social_posts", { search: "faster" })).items).toHaveLength(1);
  });

  it("refuses a change that is based on an older draft, and keeps the newer text", async () => {
    const id = await draft(owner, []);
    const { revision } = await fx.ok(owner, "read_social_post", { id });
    tick();
    await fx.ok(owner, "update_social_post", { id, revision, text: "Newer" });
    const result = await refused(owner, "update_social_post", { id, revision, text: "Older" });
    expect(result).toMatchObject({ status: 409, code: "conflict" });
    expect((await postById(fx, id)).mainText).toBe("Newer");
  });

  it("checks a text without saving it and names the network, the account and the rule", async () => {
    const x = await fx.connect("x");
    const text = "a".repeat(400);
    const checked = await fx.ok(owner, "check_social_post", { text, accountIds: [x] });
    const { name } = (await fx.auth.db.select().from(socialAccounts))[0]!;
    expect(checked).toMatchObject({
      ok: false,
      networks: [{ network: "x", characters: 400, maxCharacters: 280 }],
      problems: [{ network: "x", accounts: [name], message: expect.stringContaining("280") }],
    });
    expect(await fx.auth.db.select().from(socialPosts)).toHaveLength(0);
  });

  it("schedules nothing when a network would refuse the text", async () => {
    const x = await fx.connect("x");
    const id = await draft(owner, [x], "a".repeat(400));
    const { name } = (await fx.auth.db.select().from(socialAccounts))[0]!;
    for (const [operation, input] of [
      ["queue_social_post", { id, at: TOMORROW }],
      ["send_social_post_now", { id }],
    ] as const) {
      const result = await refused(owner, operation, input);
      expect(result.error.problems).toEqual([
        { network: "x", message: expect.stringMatching(new RegExp(`^${name}: .*280`)) },
      ]);
    }
    expect((await postById(fx, id)).status).toBe("draft");
  });

  it("queues at a clock time of the workspace or at the next free posting time", async () => {
    const x = await fx.connect("x");
    const at = await fx.ok(owner, "queue_social_post", { id: await draft(owner, [x]), at: TOMORROW });
    expect(at).toMatchObject({ status: "queued", scheduledAt: TOMORROW_UTC });
    // 11:00 in Berlin: the default times are 09:00, 12:30 and 17:00.
    const next = await fx.ok(owner, "queue_social_post", { id: await draft(owner, [x]), nextFreeSlot: true });
    expect(next).toMatchObject({ status: "queued", scheduledAt: "2027-01-10T11:30:00.000Z" });

    const id = await draft(owner, [x]);
    expect(await refused(owner, "queue_social_post", { id })).toMatchObject({ code: "time_needed" });
    expect(await refused(owner, "queue_social_post", { id, at: "2027-03-28T02:30" })).toMatchObject({
      status: 400,
      code: "bad_time",
    });
    expect((await postById(fx, id)).status).toBe("draft");
  });

  it("gives no post a time until the time zone is chosen", async () => {
    // Its own token: the limit on changes counts per token, and this file shares one clock.
    const mine = (await fx.token()).token;
    const id = await draft(mine, [await fx.connect("x")]);
    fx.studio.zoneMissing = true;
    try {
      for (const [name, input] of [
        ["queue_social_post", { id, at: TOMORROW }],
        ["queue_social_post", { id, nextFreeSlot: true }],
        ["move_social_post", { id, nextFreeSlot: true }],
      ] as const)
        expect(await refused(mine, name, input)).toMatchObject({ code: "time_zone_not_chosen" });
    } finally {
      fx.studio.zoneMissing = false;
    }
    expect((await postById(fx, id)).status).toBe("draft");
  });

  it("sends for approval without the publish scope, with publishing off and for a Writer, and delivers nothing", async () => {
    const x = await fx.connect("x");
    const queue = async (token: string) => {
      const id = await draft(token, [x]);
      const answer = await fx.ok(token, "queue_social_post", { id, at: TOMORROW });
      expect(answer).toMatchObject({ id, status: "waiting_approval" });
      expect(answer.message).toContain("approval");
      return id;
    };
    const ids = [await queue(drafter), await queue(writer)];
    await fx.settings({ publishing: false });
    ids.push(await queue(owner));
    fx.auth.clock.now = new Date("2027-01-11T08:05:00.000Z");
    expect(await dueDeliveryIds(fx.publish)).toEqual([]);
    for (const id of ids) expect((await firstDelivery(fx, id)).status).toBe("pending");

    expect(await refused(owner, "send_social_post_now", { id: ids[0] })).toMatchObject({
      status: 403,
      code: "publishing_off",
    });
    await fx.settings({ publishing: true });
    expect(await refused(drafter, "send_social_post_now", { id: ids[0] })).toMatchObject({
      code: "insufficient_scope",
      scope: "publish",
    });
    expect(await refused(writer, "approve_social_post", { id: ids[0] })).toMatchObject({ code: "forbidden" });
  });

  it("sends a draft and a scheduled post at once", async () => {
    const x = await fx.connect("x");
    const fromDraft = await draft(owner, [x]);
    await fx.ok(owner, "send_social_post_now", { id: fromDraft });
    const scheduled = await draft(owner, [x], "The second one");
    await fx.ok(owner, "queue_social_post", { id: scheduled, at: TOMORROW });
    await fx.ok(owner, "send_social_post_now", { id: scheduled });
    const due = await dueDeliveryIds(fx.publish);
    expect(due).toHaveLength(2);
    for (const id of due) await deliverOne(fx.publish, id);
    const read = await fx.ok(owner, "read_social_post", { id: fromDraft });
    expect(read).toMatchObject({
      status: "published",
      problems: [],
      accounts: [{ status: "published", url: expect.stringContaining("http") }],
    });
  });

  it("approves a waiting post, and sends one back with the note", async () => {
    const x = await fx.connect("x");
    const wait = async () => {
      const id = await draft(writer, [x]);
      await fx.ok(writer, "queue_social_post", { id, at: TOMORROW });
      return id;
    };
    const good = await wait();
    expect(await fx.ok(editor, "approve_social_post", { id: good })).toMatchObject({
      status: "queued",
      scheduledAt: TOMORROW_UTC,
    });
    const bad = await wait();
    expect(await fx.ok(editor, "send_back_social_post", { id: bad, note: "Name the app" })).toMatchObject({
      status: "draft",
    });
    expect((await fx.ok(writer, "read_social_post", { id: bad })).reviewNote).toBe("Name the app");
  });

  it("moves a scheduled post and takes it back to drafts", async () => {
    const x = await fx.connect("x");
    const id = await draft(owner, [x]);
    await fx.ok(owner, "queue_social_post", { id, at: TOMORROW });
    expect(await fx.ok(owner, "move_social_post", { id, at: "2027-01-12T09:00" })).toMatchObject({
      status: "queued",
      scheduledAt: "2027-01-12T08:00:00.000Z",
    });
    expect(await refused(drafter, "move_social_post", { id, at: TOMORROW })).toMatchObject({
      code: "insufficient_scope",
    });
    const { revision } = await fx.ok(owner, "read_social_post", { id });
    expect(await refused(owner, "update_social_post", { id, revision, text: "Other" })).toMatchObject({
      status: 409,
      code: "not_draft",
    });
    expect(await fx.ok(drafter, "social_post_to_drafts", { id })).toMatchObject({
      status: "draft",
      scheduledAt: null,
    });
  });

  it("retries only the account that failed", async () => {
    const x = await fx.connect("x");
    const id = await draft(owner, [x]);
    await fx.ok(owner, "send_social_post_now", { id });
    const delivery = await firstDelivery(fx, id);
    await fx.auth.db
      .update(socialDeliveries)
      .set({ status: "failed", nextAttemptAt: null, lastError: "The network was away." })
      .where(eq(socialDeliveries.id, delivery.id));
    await fx.auth.db.update(socialPosts).set({ status: "failed" }).where(eq(socialPosts.id, id));
    expect(await refused(writer, "retry_social_post", { id })).toMatchObject({ code: "forbidden" });
    await fx.ok(owner, "retry_social_post", { id });
    await deliverOne(fx.publish, delivery.id);
    expect((await deliveryById(fx, delivery.id)).status).toBe("published");
  });

  it("answers 404 for another app's post to a member limited to one app, and never lists or names it", async () => {
    const own = await fx.connect("x", ["gridora"]);
    const other = await fx.connect("linkedin", ["stackly"]);
    const theirs = await draft(owner, [other], "Stackly news");
    const mixed = await draft(owner, [own, other], "Both");
    const mine = await draft(owner, [own], "Gridora news");
    const unwritten = await draft(owner, [], "No accounts yet");
    const list = await fx.ok(gridora, "list_social_posts");
    expect(list.items.map((i: { id: string }) => i.id)).toEqual([mine]);
    for (const id of [theirs, mixed, unwritten])
      for (const [name, input] of [
        ["read_social_post", { id }],
        ["queue_social_post", { id, at: TOMORROW }],
        ["social_post_to_drafts", { id }],
      ] as const)
        expect(await refused(gridora, name, input)).toMatchObject({ status: 404, code: "not_found" });
    expect(await refused(gridora, "list_social_posts", { app: "stackly" })).toMatchObject({ status: 404 });
    expect(
      await refused(gridoraWriter, "create_social_post", { text: "Hello", accountIds: [other] }),
    ).toMatchObject({ status: 404, code: "account_not_found" });
    const photo = await fx.addMedia({ appSlug: "stackly" });
    expect(
      await refused(gridoraWriter, "check_social_post", {
        text: "Hi",
        accountIds: [own],
        fileIds: [photo.id],
      }),
    ).toMatchObject({ status: 404, code: "media_not_found" });
  });

  it("copies a sent post into a draft, and deletes drafts only", async () => {
    const x = await fx.connect("x");
    const id = await draft(owner, [x], "Sent already");
    await fx.ok(owner, "send_social_post_now", { id });
    for (const due of await dueDeliveryIds(fx.publish)) await deliverOne(fx.publish, due);
    const copy = await fx.ok(drafter, "duplicate_social_post", { id });
    expect(copy).toMatchObject({ status: "draft", message: "The copy is a draft." });
    expect(copy.id).not.toBe(id);
    expect(copy.studioUrl).toContain(copy.id);
    expect((await postById(fx, copy.id)).mainText).toBe("Sent already");
    expect((await refused(owner, "delete_social_draft", { id })).status).toBe(409);
    expect((await postById(fx, id)).status).toBe("published");
    await fx.ok(drafter, "delete_social_draft", { id: copy.id });
    expect(await refused(owner, "read_social_post", { id: copy.id })).toMatchObject({ status: 404 });
    expect(await refused(gridoraWriter, "delete_social_draft", { id: copy.id })).toMatchObject({
      status: 404,
    });
  });

  it("closes the page a client sees", async () => {
    const id = await draft(owner, [await fx.connect("x")]);
    const share = { ...fx.publish, secret: fx.auth.deps.secret };
    const made = await sharePost(share, fx.ownerGuard, id, { days: 7 });
    if (!made.ok) throw new Error(made.message);
    expect(await sharedPost(share, made.token)).not.toBeNull();
    expect(await refused(viewer, "close_client_page", { id })).toMatchObject({ status: 403 });
    await fx.ok(drafter, "close_client_page", { id });
    expect(await sharedPost(share, made.token)).toBeNull();
    expect(await refused(drafter, "close_client_page", { id })).toMatchObject({ code: "not_shared" });
  });

  it("refuses a role without the permission before it looks at the input", async () => {
    for (const name of ["list_social_posts", "create_social_post", "queue_social_post"])
      expect(await refused(viewer, name, { wrong: true })).toMatchObject({ status: 403, code: "forbidden" });
    expect(await refused(owner, "create_social_post", { text: "Hi", color: "red" })).toMatchObject({
      status: 400,
      code: "invalid_input",
    });
  });
});
