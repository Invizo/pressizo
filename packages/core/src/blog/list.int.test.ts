import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apps, posts, postSites } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { listPostAuthors, listPosts, listPostsAfter, type PostSort, type SortDirection } from "./list";

let fx: AuthFixture;
const session = (appScope: string[] | null): GuardSession => ({
  member: { id: "m", email: "a@example.com", name: "A", appScope },
  role: { id: "r", key: null, name: "R", permissions: ["blog.view"] },
});

beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", blogEnabled: true },
    { slug: "odoosync", name: "OdooSync", blogEnabled: true },
    { slug: "quiet", name: "Quiet", blogEnabled: false },
  ]);
  const base = { date: "2027-01-05" };
  await fx.db.insert(posts).values([
    { ...base, appSlug: "gridora", slug: "a", title: "Waiting one", status: "in_review", authorName: "Ana" },
    { ...base, appSlug: "gridora", slug: "b", title: "Live one", status: "visible", authorName: "Ben" },
    { ...base, appSlug: "odoosync", slug: "c", title: "Other app", status: "in_review", authorName: "Ana" },
    { ...base, appSlug: "quiet", slug: "d", title: "Blog off", status: "hidden", authorName: "Ana" },
  ]);
});
afterAll(() => fx.close());

describe("listPosts", () => {
  it("filters Gridora posts by In review", async () => {
    const res = await listPosts(fx.db, session(null), { app: "gridora", status: "in_review" });
    expect(res.items.map((p) => p.title)).toEqual(["Waiting one"]);
  });

  it("a Writer scoped to Gridora never sees another app's posts", async () => {
    const res = await listPosts(fx.db, session(["gridora"]), {});
    expect(res.items.map((p) => p.appSlug).sort()).toEqual(["gridora", "gridora"]);
    const other = await listPosts(fx.db, session(["gridora"]), { app: "odoosync" });
    expect(other.items).toEqual([]);
  });

  it("only lists apps whose blog is switched on", async () => {
    const res = await listPosts(fx.db, session(null), {});
    expect(res.items.map((p) => p.appSlug)).not.toContain("quiet");
  });

  it("searches title and filters by author", async () => {
    expect((await listPosts(fx.db, session(null), { search: "live" })).items).toHaveLength(1);
    expect((await listPosts(fx.db, session(null), { author: "Ana" })).total).toBe(2);
    expect(await listPostAuthors(fx.db, session(["gridora"]))).toEqual(["Ana", "Ben"]);
  });

  it("sorts by title, by the day a post goes out and by last change, in both directions", async () => {
    await fx.db.insert(apps).values({ slug: "sorted", name: "Sorted", blogEnabled: true });
    const at = (iso: string) => new Date(iso);
    await fx.db.insert(posts).values([
      {
        appSlug: "sorted",
        slug: "s1",
        title: "banana",
        date: "2027-01-02",
        updatedAt: at("2026-12-03T10:00:00Z"),
      },
      {
        appSlug: "sorted",
        slug: "s2",
        title: "Apple",
        date: "2027-01-03",
        updatedAt: at("2026-12-01T10:00:00Z"),
      },
      {
        appSlug: "sorted",
        slug: "s3",
        title: "Cherry",
        // Its own date is the oldest, but it is scheduled for later than the others.
        date: "2027-01-01",
        status: "scheduled",
        scheduledAt: at("2027-02-01T08:00:00Z"),
        updatedAt: at("2026-12-02T10:00:00Z"),
      },
    ]);
    const order = async (sort?: PostSort, dir?: SortDirection) =>
      (await listPosts(fx.db, session(null), { app: "sorted", sort, dir })).items.map((p) => p.title);
    expect(await order()).toEqual(["banana", "Cherry", "Apple"]);
    expect(await order("updated", "asc")).toEqual(["Apple", "Cherry", "banana"]);
    expect(await order("title", "asc")).toEqual(["Apple", "banana", "Cherry"]);
    expect(await order("title", "desc")).toEqual(["Cherry", "banana", "Apple"]);
    expect(await order("date", "desc")).toEqual(["Cherry", "Apple", "banana"]);
    expect(await order("date", "asc")).toEqual(["banana", "Apple", "Cherry"]);
  });
});

describe("a post on several websites", () => {
  beforeAll(async () => {
    await fx.db.insert(apps).values([
      { slug: "atlas", name: "Atlas", blogEnabled: true },
      { slug: "birch", name: "Birch", blogEnabled: true },
      { slug: "cedar", name: "Cedar", blogEnabled: true },
    ]);
    const [both] = await fx.db
      .insert(posts)
      .values([
        { appSlug: "atlas", slug: "both", title: "On three", date: "2027-03-01" },
        { appSlug: "birch", slug: "own", title: "Only Birch", date: "2027-03-02" },
      ])
      .returning({ id: posts.id });
    await fx.db.insert(postSites).values([
      { postId: both!.id, appSlug: "cedar", slug: "both", date: "2027-03-05" },
      { postId: both!.id, appSlug: "birch", slug: "both-there", date: "2027-03-04" },
    ]);
  });
  const on = async (app: string, scope: string[] | null = null) =>
    (await listPosts(fx.db, session(scope), { app, sort: "date", dir: "desc" })).items;

  it("is listed for each of them, with the date it has there", async () => {
    expect((await on("atlas")).map((p) => [p.title, p.date])).toEqual([["On three", "2027-03-01"]]);
    expect((await on("birch")).map((p) => [p.title, p.date])).toEqual([
      ["On three", "2027-03-04"],
      ["Only Birch", "2027-03-02"],
    ]);
    const res = await listPosts(fx.db, session(null), { app: "birch", limit: 1 });
    expect(res).toMatchObject({ total: 2 });
    expect(await listPostsAfter(fx.db, session(null), { app: "birch" }, null, 10)).toHaveLength(2);
  });

  it("is listed once without a filter, with the names of its other websites", async () => {
    const all = (await listPosts(fx.db, session(null), { search: "On three" })).items;
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      appName: "Atlas",
      date: "2027-03-01",
      sites: [
        { slug: "birch", name: "Birch" },
        { slug: "cedar", name: "Cedar" },
      ],
      otherSites: 0,
    });
  });

  it("names the website it is filtered to before the others", async () => {
    expect((await on("cedar"))[0]!.sites.map((s) => s.name)).toEqual(["Cedar", "Birch"]);
  });

  it("names no website out of reach, and does not tell through the filter that the post is on it", async () => {
    const [mine] = await on("atlas", ["atlas", "cedar"]);
    expect(mine).toMatchObject({ sites: [{ slug: "cedar", name: "Cedar" }], otherSites: 1 });
    expect(await on("birch", ["atlas", "cedar"])).toEqual([]);
  });
});
