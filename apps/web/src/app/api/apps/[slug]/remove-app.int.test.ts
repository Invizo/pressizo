import { apps, posts } from "@studio/core/db/schema";
import { storeStorage } from "@studio/core/site/storage";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../../testing/web-fixture";

let fx: WebFixture;
beforeAll(async () => {
  fx = await createWebFixture();
  await storeStorage(fx.auth.db, "studio", null);
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop" },
    { slug: "full", name: "Full" },
  ]);
  await fx.auth.db.insert(posts).values({ appSlug: "full", slug: "a", title: "A", date: "2027-01-01" });
});
afterAll(() => fx.close());

const remove = async (who: SignedIn | null, slug: string, headers: Record<string, string> = {}) =>
  (await import("./route")).DELETE(fx.request(`/api/apps/${slug}`, who, { method: "DELETE", headers }), {
    params: Promise.resolve({ slug }),
  });

describe("DELETE /api/apps/{slug}", () => {
  it("needs the permission, the member's own apps and the page's own token", async () => {
    for (const role of ["editor", "writer", "viewer"] as const)
      expect([role, (await remove(await fx.signIn(role), "shop")).status]).toEqual([role, 403]);
    expect((await remove(await fx.signIn("admin", ["full"]), "shop")).status).toBe(404);
    expect((await remove(null, "shop")).status).toBe(401);
    const owner = await fx.signIn("owner");
    expect((await remove({ ...owner, csrf: "wrong" }, "shop")).status).toBe(403);
    expect((await fx.auth.db.select().from(apps)).filter((a) => a.removedAt)).toEqual([]);
  });

  it("removes an empty app and says what a full one holds", async () => {
    const owner = await fx.signIn("owner");
    const full = await remove(owner, "full");
    expect(full.status).toBe(409);
    expect(await full.json()).toMatchObject({ error: "app_in_use", holds: [{ kind: "posts", count: 1 }] });
    expect((await remove(owner, "shop")).status).toBe(200);
    expect((await remove(owner, "shop")).status).toBe(404);
  });
});

describe("PATCH /api/apps/{slug}", () => {
  const rename = async (who: SignedIn | null, slug: string, name: unknown) =>
    (await import("./route")).PATCH(
      fx.request(`/api/apps/${slug}`, who, { method: "PATCH", body: JSON.stringify({ name }) }),
      { params: Promise.resolve({ slug }) },
    );

  it("renames for a member who may set up apps, inside their own apps", async () => {
    expect((await rename(await fx.signIn("editor"), "full", "New")).status).toBe(403);
    expect((await rename(await fx.signIn("admin", ["shop"]), "full", "New")).status).toBe(404);
    const done = await rename(await fx.signIn("owner"), "full", "Full house");
    expect([done.status, await done.json()]).toEqual([200, { slug: "full", name: "Full house" }]);
  });
});
