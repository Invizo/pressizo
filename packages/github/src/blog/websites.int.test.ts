import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appHoldings } from "@studio/core/apps/remove";
import { checkPost } from "@studio/core/blog/check-db";
import { editorState, saveDraft } from "@studio/core/blog/draft";
import { postById } from "@studio/core/blog/list";
import { sitesOf, type PostSite } from "@studio/core/blog/sites";
import { activityLog, apps, media, posts, postSites, postVersions } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { STUDIO_SITE, storeStorage } from "@studio/core/site/storage";
import { getSiteProfile, storeSiteProfile } from "@studio/core/site/store";
import { newWebsiteState } from "@studio/core/website/guard";
import { answerCategories, answerPicture, answerPost, answerPosts } from "@studio/core/website/http";
import { ask, createWebsiteFixture, type WebsiteFixture } from "@studio/core/website/testing";
import { actorOf } from "./create";
import { deletePost, listDeleted, restoreDeleted } from "./history";
import { movePost } from "./move";
import { savePost, type PostDeps } from "./save";
import { makeHidden, makeVisible, publishDuePost, schedulePost } from "./visibility";

let fx: WebsiteFixture;
let deps: PostDeps;
let OWNER: GuardSession;
/** May write and publish, but only for the shop. */
let SHOP_ONLY: GuardSession;
let keys: Record<"shop" | "notes", string>;
const db = () => fx.auth.db;
const LATER = "2099-01-01T09:00";

const notes = (over: Partial<PostSite> = {}): PostSite => ({
  app: "notes",
  slug: "stock-notes",
  category: "Guides",
  tags: ["stock"],
  date: "2027-01-03",
  ...over,
});

beforeAll(async () => {
  fx = await createWebsiteFixture();
  deps = {
    db: db(),
    timeZone: "Europe/Berlin",
    now: () => fx.auth.clock.now,
    github: {
      db: db(),
      config: null,
      api: () => {
        throw new Error("GitHub was asked");
      },
    },
    store: fx.deps.store,
  } as unknown as PostDeps;
  const permissions = ["blog.view", "blog.write", "blog.publish", "blog.delete"];
  const role = { id: "r", key: null, name: "Editor", permissions };
  OWNER = {
    member: { id: fx.auth.ownerId, email: "owner@example.com", name: "Olga", appScope: null },
    role,
  };
  const id = await fx.auth.addMember("shop@example.com");
  SHOP_ONLY = { member: { id, email: "shop@example.com", name: "Sam", appScope: ["shop"] }, role };
  keys = { shop: (await fx.makeKey("shop")).key, notes: (await fx.makeKey("notes")).key };
  await db().insert(apps).values({ slug: "third", name: "Third" });
  await db().update(apps).set({ blogEnabled: true });
});
afterAll(() => fx.auth.close());
beforeEach(async () => {
  fx.deps.state = newWebsiteState();
  await db().delete(posts);
  await db().delete(postVersions);
  await db().delete(media);
  await fx.auth.temp.sql`delete from rate_limit_counters`;
});

const newPost = (over: Partial<typeof posts.$inferInsert> = {}) =>
  fx.addPost({
    slug: "sync-stock",
    title: "Sync stock",
    description: "How stock stays in step.",
    body: "Hello.\n",
    status: "hidden",
    tags: ["shop-tag"],
    category: "News",
    ...over,
  });

const post = async (id: string) => (await postById(db(), id))!;
async function draft(id: string, fields: Record<string, unknown>, session = OWNER) {
  const row = await post(id);
  return saveDraft(db(), session, id, { body: row.draftBody ?? row.body, fields });
}
const save = (id: string, session = OWNER) => savePost(deps, session, actorOf(session), id);
const show = (id: string, session = OWNER) => makeVisible(deps, session, actorOf(session), id);
const sites = (id: string) => sitesOf(db(), id);

/** A saved post on the shop and the notes. */
async function onBoth(over: Partial<typeof posts.$inferInsert> = {}) {
  const id = await newPost(over);
  await draft(id, { sites: [notes()] });
  expect(await save(id)).toMatchObject({ ok: true });
  return id;
}

type Listed = { slug: string; date: string; category: string | null; tags: string[] };
async function list(app: "shop" | "notes", query = "") {
  const res = await answerPosts(fx.deps, ask(`${app}/posts${query}`, keys[app]), app);
  return ((await res.json()) as { posts: Listed[] }).posts;
}
const read = (app: "shop" | "notes", slug: string) =>
  answerPost(fx.deps, ask(`${app}/posts/${slug}`, keys[app]), app, slug);

describe("a post on two websites", () => {
  it("keeps a category, tags, address and date for each", async () => {
    const id = await onBoth();
    expect(await post(id)).toMatchObject({ appSlug: "shop", slug: "sync-stock", category: "News" });
    expect(await sites(id)).toEqual([notes()]);
    const [entry] = await db()
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.targetId, id), eq(activityLog.action, "post.saved")));
    expect(entry!.details).toMatchObject({ websites: ["shop", "notes"] });
  });

  it("counts a changed website as a change, and the same one as none", async () => {
    const id = await onBoth();
    expect(await save(id)).toMatchObject({ ok: true, unchanged: true });
    await draft(id, { sites: [notes({ category: "Tips" })] });
    expect(await save(id)).toMatchObject({ ok: true, unchanged: false });
    expect(await sites(id)).toEqual([notes({ category: "Tips" })]);
  });

  it("changes no website before it is saved", async () => {
    const id = await newPost();
    await show(id);
    await draft(id, { sites: [notes()] });
    expect(await list("notes")).toEqual([]);
    expect(editorState(await post(id)).fields.sites).toEqual([notes()]);
    expect(await sites(id)).toEqual([]);
  });

  it("drops an unknown website, one named twice and the main one", async () => {
    const id = await newPost();
    await draft(id, {
      sites: [notes({ slug: "first" }), notes(), { app: "nowhere" }, { app: "shop", slug: "x" }, "text"],
    });
    expect(editorState(await post(id)).fields.sites).toEqual([notes()]);
  });

  it("is kept with everything it has when the main text is all a draft sends", async () => {
    const id = await onBoth();
    await draft(id, { title: "New title" });
    expect(editorState(await post(id)).fields.sites).toEqual([notes()]);
  });
});

describe("posts that went to GitHub while on two websites", () => {
  afterEach(() => storeStorage(db(), "studio", fx.auth.ownerId));

  it("can leave the second one, take that back, and go to no other", async () => {
    const id = await onBoth();
    await storeSiteProfile(db(), STUDIO_SITE, fx.auth.ownerId);
    await storeStorage(db(), "github", fx.auth.ownerId);
    const drafted = async () => editorState(await post(id)).fields.sites;
    await draft(id, { sites: [] });
    expect(await drafted()).toEqual([]);
    await draft(id, { sites: [notes(), notes({ app: "third" })] });
    expect(await drafted()).toEqual([notes()]);
  });
});

describe("an address on a second website", () => {
  const check = async (id: string, scope: string[] | null = null) => {
    const row = await post(id);
    const { fields, body } = editorState(row);
    const site = (await getSiteProfile(db()))!;
    return checkPost(db(), { postId: id, app: "shop", fields, body, site, saved: row, scope });
  };

  it("is refused when a post has it there, with a free one", async () => {
    await fx.addPost({ slug: "stock-notes", appSlug: "notes", status: "hidden" });
    const id = await newPost();
    await draft(id, { sites: [notes()] });
    const { problems } = await check(id);
    expect(problems).toEqual([
      expect.objectContaining({ field: "slug", app: "notes", suggestion: "stock-notes-2" }),
    ]);
    expect(problems[0]!.message).toContain("Notes");
    expect(await save(id)).toMatchObject({ ok: false, status: 422 });
    expect(await sites(id)).toEqual([]);
  });

  it("is refused when the other post has the website ticked only", async () => {
    await onBoth();
    const id = await fx.addPost({ slug: "own", appSlug: "notes", status: "hidden", description: "d" });
    await draft(id, { slug: "stock-notes" });
    expect(await save(id)).toMatchObject({ ok: false, status: 422 });
  });

  it("may be the same as on the main website", async () => {
    const id = await newPost();
    await draft(id, { sites: [notes({ slug: "sync-stock" })] });
    expect(await save(id)).toMatchObject({ ok: true });
  });

  it("does not name a website the member cannot see", async () => {
    const id = await onBoth();
    await fx.addPost({ slug: "stock-notes", appSlug: "notes", status: "hidden" });
    const { problems } = await check(id, ["shop"]);
    expect(problems).toHaveLength(1);
    expect(JSON.stringify(problems)).not.toMatch(/notes/i);
  });
});

describe("a member who can write for one of the websites", () => {
  it("cannot add, change or leave out the other one", async () => {
    const id = await onBoth();
    for (const given of [[], [notes({ category: "Mine" })], [notes(), notes({ app: "third" })]]) {
      expect(await draft(id, { sites: given }, SHOP_ONLY)).toMatchObject({ ok: true });
      expect(editorState(await post(id)).fields.sites).toEqual([notes()]);
    }
  });

  it("saves a hidden post, but does not publish, change or delete a live one", async () => {
    const id = await onBoth();
    await draft(id, { title: "By Sam" }, SHOP_ONLY);
    expect(await save(id, SHOP_ONLY)).toMatchObject({ ok: true });

    const refused = { ok: false, status: 403, code: "forbidden" };
    expect(await show(id, SHOP_ONLY)).toMatchObject(refused);
    expect(await schedulePost(deps, SHOP_ONLY, actorOf(SHOP_ONLY), id, LATER)).toMatchObject(refused);
    expect((await post(id)).status).toBe("hidden");

    expect(await show(id)).toMatchObject({ ok: true });
    await draft(id, { title: "Live change" }, SHOP_ONLY);
    expect(await save(id, SHOP_ONLY)).toMatchObject(refused);
    expect(await makeHidden(deps, SHOP_ONLY, actorOf(SHOP_ONLY), id)).toMatchObject(refused);
    expect(await deletePost(deps, SHOP_ONLY, actorOf(SHOP_ONLY), id, "DELETE")).toMatchObject(refused);
    expect(await post(id)).toMatchObject({ status: "visible", title: "By Sam", deletedAt: null });
  });
});

describe("what each website reads", () => {
  it("gets the post under its own address, date and tags", async () => {
    const id = await onBoth();
    expect(await list("notes")).toEqual([]);
    await show(id);
    expect(await list("shop")).toMatchObject([
      { slug: "sync-stock", date: "2027-01-01", tags: ["shop-tag"] },
    ]);
    expect(await list("notes")).toMatchObject([{ slug: "stock-notes", date: "2027-01-03", tags: ["stock"] }]);
    expect((await read("notes", "stock-notes")).status).toBe(200);
    expect((await read("notes", "sync-stock")).status).toBe(404);
    expect((await read("shop", "stock-notes")).status).toBe(404);
  });

  it("gets its own category, and finds the post by that one only", async () => {
    const id = await onBoth();
    await show(id);
    const counted = async (app: "shop" | "notes") =>
      (await answerCategories(fx.deps, ask(`${app}/categories`, keys[app]), app)).json();
    expect((await list("shop")).map((p) => p.category)).toEqual(["News"]);
    expect((await list("notes")).map((p) => p.category)).toEqual(["Guides"]);
    expect(await list("notes", "?category=Guides")).toHaveLength(1);
    expect(await list("notes", "?category=News")).toEqual([]);
    expect(await counted("shop")).toEqual({ categories: [{ name: "News", posts: 1 }] });
    expect(await counted("notes")).toEqual({ categories: [{ name: "Guides", posts: 1 }] });

    // None on the second website is none, not the one of the main website.
    await draft(id, { category: "Not saved", sites: [notes({ category: "" })] });
    expect((await list("shop")).map((p) => p.category)).toEqual(["News"]);
    await save(id);
    expect((await list("notes")).map((p) => p.category)).toEqual([null]);
    expect(await counted("notes")).toEqual({ categories: [] });
  });

  it("orders and pages by the date of that website", async () => {
    const id = await onBoth();
    await show(id);
    await fx.addPost({ slug: "between", appSlug: "notes", date: "2027-01-02" });
    await fx.addPost({ slug: "newest", appSlug: "notes", date: "2027-01-04" });
    const seen: string[] = [];
    let next: string | null = "";
    while (next !== null) {
      const query: string = `limit=1${next ? `&cursor=${encodeURIComponent(next)}` : ""}`;
      const res = await answerPosts(fx.deps, ask(`notes/posts?${query}`, keys.notes), "notes");
      const page = (await res.json()) as { posts: Listed[]; nextCursor: string | null };
      seen.push(...page.posts.map((p) => p.slug));
      next = page.nextCursor;
    }
    expect(seen).toEqual(["newest", "stock-notes", "between"]);
  });

  it("gets the pictures of the main website's library, at its own address", async () => {
    const { src, file } = await fx.addPicture({ description: "Two shelves" });
    const other = await fx.addPicture({ fileName: "Unused.webp" });
    const id = await onBoth({ body: `![Shelves](${src})\n`, cover: src, coverAlt: "Shelves" });
    await show(id);
    const answer = JSON.stringify(await (await read("notes", "stock-notes")).json());
    expect(answer).toContain(`/api/content/v1/notes/images/${encodeURIComponent(file)}`);
    expect(answer).not.toContain("mainApp");
    expect(answer).not.toContain("/v1/shop/");
    const get = (app: string, name: string) =>
      answerPicture(fx.deps, ask(`${app}/images/${name}`, null), app, name);
    expect((await get("notes", file)).status).toBe(200);
    expect((await get("notes", other.file)).status).toBe(404);
    expect((await get("third", file)).status).toBe(404);
  });

  it("loses the post when it is unticked, and the main website keeps it", async () => {
    const id = await onBoth();
    await show(id);
    await draft(id, { sites: [] });
    expect(await list("notes")).toHaveLength(1);
    expect(await save(id)).toMatchObject({ ok: true, unchanged: false });
    expect(await list("notes")).toEqual([]);
    expect(await list("shop")).toHaveLength(1);
  });

  it("gets a scheduled post when its time has come", async () => {
    const id = await onBoth();
    expect(await schedulePost(deps, OWNER, actorOf(OWNER), id, LATER)).toMatchObject({ ok: true });
    const before = fx.auth.clock.now;
    fx.auth.clock.now = new Date((await post(id)).scheduledAt!.getTime() + 1000);
    try {
      expect(await publishDuePost(deps, id, { finalAttempt: false })).toMatchObject({
        done: "published",
      });
    } finally {
      fx.auth.clock.now = before;
    }
    expect(await list("notes")).toHaveLength(1);
  });
});

describe("another main website", () => {
  it("swaps the two, each with what it had", async () => {
    const id = await onBoth();
    await show(id);
    expect(await movePost(deps, OWNER, actorOf(OWNER), id, "notes")).toMatchObject({
      ok: true,
      slug: "stock-notes",
    });
    expect(await post(id)).toMatchObject({
      appSlug: "notes",
      slug: "stock-notes",
      category: "Guides",
      tags: ["stock"],
      date: "2027-01-03",
    });
    expect(await sites(id)).toEqual([
      { app: "shop", slug: "sync-stock", category: "News", tags: ["shop-tag"], date: "2027-01-01" },
    ]);
    expect(await list("shop")).toMatchObject([{ slug: "sync-stock" }]);
    expect(await list("notes")).toMatchObject([{ slug: "stock-notes" }]);
  });

  it("swaps an unsaved draft as well", async () => {
    const id = await onBoth();
    await draft(id, { category: "Draft news", sites: [notes({ category: "Draft guides" })] });
    await movePost(deps, OWNER, actorOf(OWNER), id, "notes");
    const { fields } = editorState(await post(id));
    expect(fields).toMatchObject({ category: "Draft guides", slug: "stock-notes" });
    expect(fields.sites).toMatchObject([{ app: "shop", category: "Draft news" }]);
  });

  it("moves the post off the old one when the new one was not ticked", async () => {
    const id = await onBoth();
    expect(await movePost(deps, OWNER, actorOf(OWNER), id, "third")).toMatchObject({ ok: true });
    expect(await post(id)).toMatchObject({ appSlug: "third", slug: "sync-stock" });
    expect(await sites(id)).toEqual([notes()]);
  });
});

describe("deleting", () => {
  it("takes the post off every website and brings it back to each", async () => {
    const id = await onBoth();
    await show(id);
    expect(await deletePost(deps, OWNER, actorOf(OWNER), id, "DELETE")).toMatchObject({ ok: true });
    expect(await list("notes")).toEqual([]);
    expect(await restoreDeleted(deps, SHOP_ONLY, actorOf(SHOP_ONLY), id)).toMatchObject({ status: 403 });
    expect(await restoreDeleted(deps, OWNER, actorOf(OWNER), id)).toMatchObject({ ok: true });
    expect(await sites(id)).toEqual([notes()]);
  });

  it("lists it in the trash of each website, and of no other", async () => {
    const id = await onBoth();
    expect(await deletePost(deps, OWNER, actorOf(OWNER), id, "DELETE")).toMatchObject({ ok: true });
    const trash = async (app?: string, session = OWNER) =>
      (await listDeleted(deps, session, { app })).items.map((p) => [p.appName, p.sites, p.otherSites]);
    const listed = [["Shop", [{ slug: "notes", name: "Notes" }], 0]];
    expect(await trash()).toEqual(listed);
    expect(await trash("notes")).toEqual(listed);
    expect(await trash("third")).toEqual([]);
    expect(await trash("shop", SHOP_ONLY)).toEqual([["Shop", [], 1]]);
    expect(await trash("notes", SHOP_ONLY)).toEqual([]);
  });

  it("does not bring it back over another post's address", async () => {
    const id = await onBoth();
    await deletePost(deps, OWNER, actorOf(OWNER), id, "DELETE");
    await fx.addPost({ slug: "stock-notes", appSlug: "notes", status: "hidden" });
    expect(await restoreDeleted(deps, OWNER, actorOf(OWNER), id)).toMatchObject({ ok: false, status: 409 });
  });

  it("counts the post for an app that is about to be removed", async () => {
    await onBoth();
    expect((await appHoldings(db(), ["notes"], fx.auth.clock.now)).get("notes")).toContainEqual({
      kind: "posts",
      count: 1,
    });
    expect(await db().select().from(postSites)).toHaveLength(1);
  });
});
