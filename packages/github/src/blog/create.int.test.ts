import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apps, posts } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { createAuthFixture, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { actorOf, createPost, freeSlug, startPost, type BlogDeps } from "./create";

let fx: AuthFixture;
let deps: BlogDeps;
let memberId = "";
const session = (appScope: string[] | null): GuardSession => ({
  member: { id: memberId, email: "w@example.com", name: "Wren", appScope },
  role: { id: "r", key: null, name: "Writer", permissions: ["blog.view", "blog.write"] },
});

beforeAll(async () => {
  fx = await createAuthFixture();
  memberId = await fx.addMember("w@example.com");
  deps = { db: fx.db, timeZone: "Europe/Berlin", now: () => new Date("2027-01-10T23:30:00Z") };
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", blogEnabled: true },
    { slug: "odoosync", name: "OdooSync", blogEnabled: true },
    { slug: "quiet", name: "Quiet" },
  ]);
});
afterAll(() => fx.close());

describe("createPost", () => {
  it("makes a hidden post with a slug from the title, today in the workspace zone", async () => {
    const s = session(["gridora"]);
    const res = await createPost(deps, s, actorOf(s), { app: "gridora", title: "Sync stock levels" });
    if (!res.ok) throw new Error(res.message);
    const [row] = await fx.db.select().from(posts).where(eq(posts.id, res.id));
    expect(row).toMatchObject({
      slug: "sync-stock-levels",
      status: "hidden",
      date: "2027-01-11",
      authorName: "Wren",
      fileSha: null,
    });
  });

  it("started from a day on the calendar, the post carries that date (a real day only)", async () => {
    const s = session(null);
    const res = await createPost(deps, s, actorOf(s), {
      app: "gridora",
      title: "Dated from calendar",
      date: "2026-12-23",
    });
    if (!res.ok) throw new Error(res.message);
    const [row] = await fx.db.select().from(posts).where(eq(posts.id, res.id));
    expect(row).toMatchObject({ date: "2026-12-23", status: "hidden" });
    expect(
      await createPost(deps, s, actorOf(s), { app: "gridora", title: "Bad day", date: "2026-02-31" }),
    ).toMatchObject({ ok: false, status: 400 });
  });

  it("gives a second post with the same title a free slug", async () => {
    const s = session(null);
    const res = await createPost(deps, s, actorOf(s), { app: "gridora", title: "Sync stock levels" });
    expect(res.ok).toBe(true);
    expect(await freeSlug(fx.db, "gridora", "sync-stock-levels")).toBe("sync-stock-levels-3");
  });

  it("answers not found outside the member's apps and for an app with the blog off", async () => {
    const s = session(["gridora"]);
    expect(await createPost(deps, s, actorOf(s), { app: "odoosync", title: "x" })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await createPost(deps, session(null), actorOf(s), { app: "quiet", title: "x" })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await createPost(deps, session(null), actorOf(s), { app: "gridora", title: "  " })).toMatchObject({
      ok: false,
      status: 422,
    });
  });
});

describe("startPost", () => {
  const s = () => session(null);
  const start = (over: Partial<BlogDeps> = {}, input: { app: string; date?: string } = { app: "gridora" }) =>
    startPost({ ...deps, ...over }, s(), actorOf(s()), input);
  const row = async (id: string) => (await fx.db.select().from(posts).where(eq(posts.id, id)))[0]!;

  it("opens an empty hidden post in the app, dated today or the day chosen on the calendar", async () => {
    const today = await start();
    if (!today.ok) throw new Error(today.message);
    expect(await row(today.id)).toMatchObject({
      appSlug: "gridora",
      title: "",
      status: "hidden",
      date: "2027-01-11",
      authorName: "Wren",
      autosavedAt: null,
    });
    const dated = await start({}, { app: "gridora", date: "2026-12-23" });
    if (!dated.ok) throw new Error(dated.message);
    expect((await row(dated.id)).date).toBe("2026-12-23");
    expect(await start({}, { app: "gridora", date: "2026-02-31" })).toMatchObject({ ok: false, status: 400 });
  });

  it("uses an empty post of the member again after an hour, never one with text or one just opened", async () => {
    await fx.db.delete(posts);
    const at = (iso: string) => ({ now: () => new Date(iso) });
    const first = await start(at("2027-01-10T08:00:00Z"));
    const second = await start(at("2027-01-10T08:30:00Z"));
    if (!first.ok || !second.ok) throw new Error("not started");
    expect(second.id).not.toBe(first.id);
    await fx.db.update(posts).set({ autosavedAt: new Date() }).where(eq(posts.id, first.id));
    const later = await start(at("2027-01-12T08:00:00Z"), { app: "odoosync" });
    if (!later.ok) throw new Error(later.message);
    expect(later.id).toBe(second.id);
    expect(await row(later.id)).toMatchObject({ appSlug: "odoosync", date: "2027-01-12" });
  });

  it("answers not found outside the member's apps and for an app with the blog off", async () => {
    const scoped = session(["gridora"]);
    expect(await startPost(deps, scoped, actorOf(scoped), { app: "odoosync" })).toMatchObject({
      status: 404,
    });
    expect(await start({}, { app: "quiet" })).toMatchObject({ ok: false, status: 404 });
  });
});
