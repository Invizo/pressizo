import { appTermsOf } from "@studio/core/apps/terms";
import { apps } from "@studio/core/db/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebFixture, type SignedIn, type WebFixture } from "../../../../../testing/web-fixture";

let fx: WebFixture;
beforeAll(async () => {
  fx = await createWebFixture();
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop" },
    { slug: "blog", name: "Blog" },
  ]);
});
afterAll(() => fx.close());

const add = async (who: SignedIn | null, slug: string, body: unknown) =>
  (await import("./route")).POST(
    fx.request(`/api/apps/${slug}/terms`, who, { method: "POST", body: JSON.stringify(body) }),
    {
      params: Promise.resolve({ slug }),
    },
  );
const one = async (
  method: "POST" | "DELETE",
  who: SignedIn | null,
  slug: string,
  id: string,
  body?: unknown,
) =>
  (await import("./[id]/route"))[method](
    fx.request(`/api/apps/${slug}/terms/${id}`, who, { method, body: JSON.stringify(body ?? {}) }),
    { params: Promise.resolve({ slug, id }) },
  );
const names = async (slug: string) =>
  ((await appTermsOf(fx.auth.db, [slug])).get(slug) ?? []).map((t) => `${t.kind} ${t.name}`);

describe("the categories and tags of an app", () => {
  it("need the permission, the member's own apps and the page's own token, for every action", async () => {
    const owner = await fx.signIn("owner");
    const made = await add(owner, "shop", { kind: "tag", name: "Kept" });
    expect(made.status).toBe(201);
    const { id } = ((await made.json()) as { term: { id: string } }).term;
    const statuses = async (who: SignedIn | null) => [
      (await add(who, "shop", { kind: "tag", name: "New" })).status,
      (await one("POST", who, "shop", id, { name: "Other" })).status,
      (await one("DELETE", who, "shop", id)).status,
    ];
    for (const role of ["writer", "viewer"] as const)
      expect([role, await statuses(await fx.signIn(role))]).toEqual([role, [403, 403, 403]]);
    expect(await statuses(await fx.signIn("admin", ["blog"]))).toEqual([404, 404, 404]);
    expect(await statuses(await fx.signIn("editor", ["blog"]))).toEqual([404, 404, 404]);
    expect(await statuses(null)).toEqual([401, 401, 401]);
    expect(await statuses({ ...owner, csrf: "wrong" })).toEqual([403, 403, 403]);
    // The app in the address is the one that is checked, so its ID does not open another app's list.
    expect((await one("DELETE", await fx.signIn("admin", ["blog"]), "blog", id)).status).toBe(404);
    expect(await names("shop")).toEqual(["tag Kept"]);
  });

  it("are for an editor of the app too", async () => {
    const editor = await fx.signIn("editor", ["blog"]);
    const made = await add(editor, "blog", { kind: "category", name: "From an editor" });
    expect(made.status).toBe(201);
    const { id } = ((await made.json()) as { term: { id: string } }).term;
    expect((await one("POST", editor, "blog", id, { name: "Renamed" })).status).toBe(200);
    expect((await one("DELETE", editor, "blog", id)).status).toBe(200);
    expect(await names("blog")).toEqual([]);
  });

  it("are added, renamed and removed, and say what is wrong with a name", async () => {
    const owner = await fx.signIn("owner");
    const made = await add(owner, "blog", { kind: "category", name: "Guides" });
    const { id } = ((await made.json()) as { term: { id: string } }).term;
    const again = await add(owner, "blog", { kind: "category", name: "guides" });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "taken", message: 'There is already a category "Guides".' });
    expect((await add(owner, "blog", { kind: "tag", name: "a, b" })).status).toBe(422);
    expect((await add(owner, "blog", { kind: "color", name: "Red" })).status).toBe(422);
    expect((await one("POST", owner, "blog", id, { name: "How to" })).status).toBe(200);
    expect(await names("blog")).toEqual(["category How to"]);
    expect((await one("DELETE", owner, "blog", id)).status).toBe(200);
    expect((await one("DELETE", owner, "blog", id)).status).toBe(404);
    expect((await one("DELETE", owner, "blog", "not-an-id")).status).toBe(404);
    expect(await names("blog")).toEqual([]);
  });
});
