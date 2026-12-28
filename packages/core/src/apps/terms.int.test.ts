import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, appTerms, posts, postSites } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { addTerm, appTermsOf, postsPerTerm, removeTerm, renameTerm } from "./terms";

let fx: AuthFixture;
beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora" },
    { slug: "stackly", name: "Stackly" },
    { slug: "gone", name: "Gone", inSite: false, removedAt: new Date() },
  ]);
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(appTerms);
});

const actor = { memberId: null, email: "owner@example.com", name: "Owner" };
const add = (name: unknown, kind: unknown = "category", slug = "gridora") =>
  addTerm(fx.db, actor, slug, { kind, name });
async function added(name: string, kind = "category", slug = "gridora") {
  const result = await add(name, kind, slug);
  if (!result.ok) throw new Error(result.message);
  return result.term;
}
const names = async (slug = "gridora") =>
  ((await appTermsOf(fx.db, [slug])).get(slug) ?? []).map((t) => `${t.kind} ${t.name}`);

describe("categories and tags of an app", () => {
  it("lists them by name, categories first, and keeps apps apart", async () => {
    await added("shipping", "tag");
    await added("News");
    await added("guides");
    await added("Other", "category", "stackly");
    expect(await names()).toEqual(["category guides", "category News", "tag shipping"]);
    expect([...(await appTermsOf(fx.db, ["gridora", "stackly"])).keys()].sort()).toEqual([
      "gridora",
      "stackly",
    ]);
    expect(await appTermsOf(fx.db, [])).toEqual(new Map());
  });

  it("cleans up spaces and refuses a name that is empty, too long, holds a comma or is no text", async () => {
    expect(await added("  Order   limits ")).toMatchObject({ kind: "category", name: "Order limits" });
    expect(await added("x".repeat(40))).toBeTruthy();
    for (const bad of ["", "   ", "x".repeat(41), "one, two", 7, undefined])
      expect(await add(bad)).toMatchObject({ ok: false, status: 422, code: "name" });
    expect(await add("Fine", "colour")).toMatchObject({ ok: false, status: 422, code: "kind" });
  });

  it("refuses the same name twice whatever its capitals, but not in the other list or another app", async () => {
    await added("Guides");
    expect(await add("guides")).toEqual({
      ok: false,
      status: 409,
      code: "taken",
      message: 'There is already a category "Guides".',
    });
    expect(await add("Guides", "tag")).toMatchObject({ ok: true });
    expect(await add("Guides", "category", "stackly")).toMatchObject({ ok: true });
  });

  it("keeps one when two members add the same name at the same moment", async () => {
    const results = await Promise.all([add("Guides"), add("GUIDES")]);
    expect(results.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(await names()).toHaveLength(1);
  });

  it("renames, also to other capitals, and refuses a name that another one has", async () => {
    const guides = await added("Guides");
    await added("News");
    expect(await renameTerm(fx.db, actor, "gridora", guides.id, "news")).toMatchObject({ status: 409 });
    expect(await renameTerm(fx.db, actor, "gridora", guides.id, " ")).toMatchObject({ status: 422 });
    expect(await renameTerm(fx.db, actor, "gridora", guides.id, "GUIDES")).toMatchObject({ ok: true });
    expect(await names()).toEqual(["category GUIDES", "category News"]);
  });

  it("answers 404 for an app that is not there and for an entry of another app", async () => {
    const guides = await added("Guides");
    for (const slug of ["nope", "gone"]) {
      expect(await add("Guides", "tag", slug)).toMatchObject({ status: 404 });
      expect(await removeTerm(fx.db, actor, slug, guides.id)).toMatchObject({ status: 404 });
    }
    for (const id of [guides.id, "not-an-id"]) {
      expect(await renameTerm(fx.db, actor, "stackly", id, "Mine")).toMatchObject({ status: 404 });
      expect(await removeTerm(fx.db, actor, "stackly", id)).toMatchObject({ status: 404 });
    }
    expect(await names()).toEqual(["category Guides"]);
  });

  it("writes every change to Activity, and nothing when the name stays the same", async () => {
    // Activity keeps every entry, so the ones of the tests before stay.
    const before = (await fx.db.select().from(activityLog)).length;
    const tag = await added("sale", "tag");
    await renameTerm(fx.db, actor, "gridora", tag.id, "sale");
    await renameTerm(fx.db, actor, "gridora", tag.id, "offers");
    await removeTerm(fx.db, actor, "gridora", tag.id);
    const log = (await fx.db.select().from(activityLog).orderBy(activityLog.id)).slice(before);
    expect(log.map((l) => [l.action, l.appSlug, l.targetLabel])).toEqual([
      ["app.tag_added", "gridora", "sale"],
      ["app.tag_renamed", "gridora", "offers"],
      ["app.tag_removed", "gridora", "offers"],
    ]);
    expect(log[1]!.details).toMatchObject({ from: "sale" });
    expect(await names()).toEqual([]);
  });
});

describe("how many posts have a category or tag", () => {
  it("counts a post once on each website it is on, and none that is deleted", async () => {
    const made = await fx.db
      .insert(posts)
      .values([
        { appSlug: "gridora", slug: "one", date: "2027-01-10", category: "News", tags: ["a", "b"] },
        {
          appSlug: "gridora",
          slug: "two",
          date: "2027-01-10",
          category: "News",
          tags: ["a"],
          deletedAt: new Date(),
        },
        { appSlug: "stackly", slug: "three", date: "2027-01-10", category: "Other", tags: [] },
      ])
      .returning({ id: posts.id });
    await fx.db.insert(postSites).values([
      {
        postId: made[2]!.id,
        appSlug: "gridora",
        slug: "three",
        date: "2027-01-10",
        category: "News",
        tags: ["b"],
      },
    ]);
    const count = async (slug: string, kind: "category" | "tag") =>
      Object.fromEntries(await postsPerTerm(fx.db, slug, kind));
    expect(await count("gridora", "category")).toEqual({ News: 2 });
    expect(await count("gridora", "tag")).toEqual({ a: 1, b: 2 });
    expect(await count("stackly", "category")).toEqual({ Other: 1 });
  });
});
