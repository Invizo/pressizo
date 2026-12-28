import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activityLog, apps } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { setAppSwitch } from "./switches";

let fx: AuthFixture;
beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora" },
    { slug: "gone", name: "Gone", inSite: false },
  ]);
});
afterAll(() => fx.close());

const actor = { memberId: null, email: "owner@example.com", name: "Owner" };

describe("per-app blog and social switches", () => {
  it("starts off, turns on and off, and logs each change with the app", async () => {
    const [before] = await fx.db.select().from(apps).where(eq(apps.slug, "gridora"));
    expect([before!.blogEnabled, before!.socialEnabled]).toEqual([false, false]);
    expect(await setAppSwitch(fx.db, actor, "gridora", { blog: true })).toMatchObject({ ok: true });
    expect(await setAppSwitch(fx.db, actor, "gridora", { social: true })).toMatchObject({ ok: true });
    const [on] = await fx.db.select().from(apps).where(eq(apps.slug, "gridora"));
    expect([on!.blogEnabled, on!.socialEnabled]).toEqual([true, true]);
    await setAppSwitch(fx.db, actor, "gridora", { blog: false });
    const [off] = await fx.db.select().from(apps).where(eq(apps.slug, "gridora"));
    expect([off!.blogEnabled, off!.socialEnabled]).toEqual([false, true]);
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.appSlug, "gridora"));
    expect(log.map((l) => l.action).sort()).toEqual([
      "app.blog_toggled",
      "app.blog_toggled",
      "app.social_toggled",
    ]);
  });

  it("names authors to the website only after somebody switches it on", async () => {
    await fx.db.insert(apps).values({ slug: "shop", name: "Shop" });
    const shown = async () =>
      (await fx.db.select().from(apps).where(eq(apps.slug, "shop"))).map((a) => [
        a.showAuthors,
        a.blogEnabled,
      ]);
    expect(await shown()).toEqual([[false, false]]);
    expect(await setAppSwitch(fx.db, actor, "shop", { authors: true })).toMatchObject({ showAuthors: true });
    expect(await shown()).toEqual([[true, false]]);
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.appSlug, "shop"));
    expect(log.map((l) => [l.action, l.details])).toEqual([["app.authors_toggled", { on: true }]]);
  });

  it("does nothing and logs nothing when the value is already set", async () => {
    await setAppSwitch(fx.db, actor, "gridora", { social: true });
    const count = (await fx.db.select().from(activityLog).where(eq(activityLog.appSlug, "gridora"))).length;
    await setAppSwitch(fx.db, actor, "gridora", { social: true });
    expect((await fx.db.select().from(activityLog).where(eq(activityLog.appSlug, "gridora"))).length).toBe(
      count,
    );
  });

  it("keeps both changes when blog and social are switched at the same moment", async () => {
    await fx.db.insert(apps).values({ slug: "odoosync", name: "OdooSync" });
    await Promise.all([
      setAppSwitch(fx.db, actor, "odoosync", { blog: true }),
      setAppSwitch(fx.db, actor, "odoosync", { social: true }),
    ]);
    const [row] = await fx.db.select().from(apps).where(eq(apps.slug, "odoosync"));
    expect([row!.blogEnabled, row!.socialEnabled]).toEqual([true, true]);
  });

  it("refuses an unknown app, an app that left the site, and an empty change", async () => {
    expect(await setAppSwitch(fx.db, actor, "nope", { blog: true })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await setAppSwitch(fx.db, actor, "gone", { blog: true })).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(await setAppSwitch(fx.db, actor, "gridora", {})).toMatchObject({ ok: false, status: 400 });
  });
});
