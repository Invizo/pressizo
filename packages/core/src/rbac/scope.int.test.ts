import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apps, posts } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import type { GuardSession } from "./authorize";
import { filterToScope, inScopeOrNotFound, scopeCondition } from "./scope";
import { and, eq, isNull } from "drizzle-orm";

const session = (appScope: string[] | null): GuardSession => ({
  member: { id: "m", email: "you@example.com", name: "You", appScope },
  role: { id: "r", key: "writer", name: "Writer", permissions: ["blog.view"] },
});

describe("scope-aware queries", () => {
  let fx: AuthFixture;
  beforeAll(async () => {
    fx = await createAuthFixture();
    await fx.db.insert(apps).values([
      { slug: "gridora", name: "Gridora", blogEnabled: true },
      { slug: "fraudguard", name: "FraudGuard", blogEnabled: true },
    ]);
    await fx.db.insert(posts).values([
      { appSlug: "gridora", slug: "one", date: "2027-01-01" },
      { appSlug: "gridora", slug: "two", date: "2027-01-02" },
      { appSlug: "fraudguard", slug: "three", date: "2027-01-03" },
    ]);
  });
  afterAll(async () => fx.close());

  const list = (s: GuardSession) =>
    fx.db
      .select({ slug: posts.slug })
      .from(posts)
      .where(and(isNull(posts.deletedAt), scopeCondition(s, posts.appSlug)));

  it("a scoped writer lists only their app's posts", async () => {
    expect((await list(session(["gridora"]))).map((r) => r.slug).sort()).toEqual(["one", "two"]);
  });
  it("an all-apps member lists everything", async () => {
    expect(await list(session(null))).toHaveLength(3);
  });
  it("a member with no apps lists nothing", async () => {
    expect(await list(session([]))).toHaveLength(0);
  });
  it("a post of another app by id answers 404, like a post that does not exist", async () => {
    const [other] = await fx.db.select().from(posts).where(eq(posts.slug, "three"));
    const scoped = session(["gridora"]);
    expect(inScopeOrNotFound(scoped, other, (p) => p.appSlug)).toMatchObject({ ok: false, status: 404 });
    expect(inScopeOrNotFound(scoped, undefined, (p: { appSlug: string }) => p.appSlug)).toMatchObject({
      status: 404,
    });
    expect(inScopeOrNotFound(session(null), other, (p) => p.appSlug).ok).toBe(true);
  });
  it("filters an in-memory list by scope", () => {
    const items = [{ app: "gridora" }, { app: "fraudguard" }];
    expect(filterToScope(session(["fraudguard"]), items, (i) => i.app)).toEqual([{ app: "fraudguard" }]);
  });
});
