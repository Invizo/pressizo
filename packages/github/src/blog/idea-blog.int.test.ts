import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, ideas, posts } from "@studio/core/db/schema";
import { createIdea } from "@studio/core/plan/ideas";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { createAuthFixture, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { actorOf } from "./create";
import { convertIdeaToBlog, titleFromIdea } from "./idea-blog";

let fx: AuthFixture;
const session = (scope: string[] | null): GuardSession => ({
  member: { id: fx.ownerId, email: "owner@example.com", name: "Owner", appScope: scope },
  role: { id: "r", key: "owner", name: "Owner", permissions: ["blog.write", "social.draft"] },
});
const deps = () => ({ db: fx.db, timeZone: "Europe/Berlin" });
beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", blogEnabled: true, socialEnabled: true },
    { slug: "stackly", name: "Stackly", blogEnabled: false, socialEnabled: true },
  ]);
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(ideas);
  await fx.db.delete(posts);
});

describe("titleFromIdea", () => {
  it("takes the first line and cuts long ones at a word", () => {
    expect(titleFromIdea("\n  Black Friday stock tips \nmore")).toBe("Black Friday stock tips");
    const long = "word ".repeat(40);
    expect(titleFromIdea(long).length).toBeLessThanOrEqual(120);
    expect(titleFromIdea(long).endsWith("word")).toBe(true);
  });

  it("leaves formatting marks out of the title", () => {
    expect(titleFromIdea("**Black Friday** stock _tips_")).toBe("Black Friday stock tips");
    expect(titleFromIdea("- count first\n- label")).toBe("count first");
  });
});

describe("idea to blog post", () => {
  it("creates a hidden post in the idea's app with the idea text, and links the idea", async () => {
    const made = await createIdea(fx.db, session(null), {
      text: "Black Friday stock tips\nCount before you promise.",
      appSlug: "gridora",
      topics: [],
    });
    if (!made.ok) throw new Error(made.message);
    const r = await convertIdeaToBlog(deps(), session(null), actorOf(session(null)), made.id);
    expect(r).toMatchObject({ ok: true, existing: false });
    if (!r.ok) return;
    const [post] = await fx.db.select().from(posts).where(eq(posts.id, r.id));
    expect(post).toMatchObject({ appSlug: "gridora", title: "Black Friday stock tips", status: "hidden" });
    expect(post!.body).toContain("Count before you promise.");
    const [idea] = await fx.db.select().from(ideas).where(eq(ideas.id, made.id));
    expect(idea!.postId).toBe(r.id);
    const again = await convertIdeaToBlog(deps(), session(null), actorOf(session(null)), made.id);
    expect(again).toMatchObject({ ok: true, id: r.id, existing: true });
  });

  it("needs an app, and an app that has a blog", async () => {
    const none = await createIdea(fx.db, session(null), { text: "No app", topics: [] });
    const noBlog = await createIdea(fx.db, session(null), {
      text: "No blog",
      appSlug: "stackly",
      topics: [],
    });
    if (!none.ok || !noBlog.ok) throw new Error("create");
    expect(await convertIdeaToBlog(deps(), session(null), actorOf(session(null)), none.id)).toMatchObject({
      ok: false,
      code: "needs_app",
    });
    expect(await convertIdeaToBlog(deps(), session(null), actorOf(session(null)), noBlog.id)).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});

describe("a planned idea as a blog post", () => {
  const planned = async (over: Partial<Parameters<typeof createIdea>[2]> = {}) => {
    const made = await createIdea(
      fx.db,
      session(null),
      { text: "Stock tips", appSlug: "gridora", ...over },
      { timeZone: "Europe/Berlin", now: new Date("2028-01-10T10:00:00.000Z") },
    );
    if (!made.ok) throw new Error(made.code);
    return made.id;
  };
  const read = async (id: string) => (await fx.db.select().from(posts).where(eq(posts.id, id)))[0]!;

  it("keeps the reviewed title, description and text", async () => {
    const r = await convertIdeaToBlog(deps(), session(null), actorOf(session(null)), await planned(), {
      title: "Count stock before a sale",
      description: "Three checks to do the day before.",
      body: "## Start with the shelves",
    });
    if (!r.ok) throw new Error(r.code);
    expect(await read(r.id)).toMatchObject({
      title: "Count stock before a sale",
      slug: "count-stock-before-a-sale",
      description: "Three checks to do the day before.",
      body: "## Start with the shelves\n",
      status: "hidden",
    });
  });

  it("uses the planned day as the post date", async () => {
    const id = await planned({ plannedFor: "2028-03-14" });
    const r = await convertIdeaToBlog(deps(), session(null), actorOf(session(null)), id);
    if (!r.ok) throw new Error(r.code);
    expect((await read(r.id)).date).toBe("2028-03-14");
  });
});
