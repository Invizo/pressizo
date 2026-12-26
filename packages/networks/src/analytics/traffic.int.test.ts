import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, posts } from "@studio/core/db/schema";
import { storeSiteProfile } from "@studio/core/site/store";
import { REGISTRY_SITE, SINGLE_SITE } from "@studio/core/testing/site";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import { cloudflareSettingsFrom, resetTrafficCache, blogTraffic, type CloudflareSettings } from "./traffic";

let fx: PublishFixture;
beforeAll(async () => {
  fx = await createPublishFixture();
  await fx.auth.db.insert(apps).values({ slug: "odoosync", name: "OdooSync" }).onConflictDoNothing();
  await fx.auth.db.update(apps).set({ blogEnabled: true, inSite: true });
  await fx.auth.db.insert(posts).values([
    {
      appSlug: "gridora",
      slug: "bulk-edit",
      title: "Bulk edit prices",
      date: "2026-12-01",
      status: "visible",
      authorName: "A",
    },
    {
      appSlug: "odoosync",
      slug: "orders",
      title: "Orders to Odoo",
      date: "2026-12-01",
      status: "visible",
      authorName: "A",
    },
  ]);
});
afterAll(() => fx.close());
beforeEach(() => resetTrafficCache());

const SETTINGS: CloudflareSettings = {
  token: "test-token-value",
  accountId: "acc123",
  siteTag: "site123",
  apiUrl: "https://cloudflare.mock.example.com",
};
const NOW = new Date("2026-12-14T07:00:00.000Z");

const ROWS = [
  { count: 100, dimensions: { requestPath: "/gridora/blog/" }, sum: { visits: 60 } },
  { count: 70, dimensions: { requestPath: "/gridora/blog/bulk-edit/" }, sum: { visits: 40 } },
  { count: 30, dimensions: { requestPath: "/odoosync/blog/orders/" }, sum: { visits: 20 } },
  { count: 500, dimensions: { requestPath: "/gridora/pricing/" }, sum: { visits: 300 } },
];

function stub() {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(
      JSON.stringify({ data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: ROWS }] } } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return { fetchStub, calls };
}

describe("pages of another site", () => {
  const rows = (...paths: string[]) =>
    (async () =>
      new Response(
        JSON.stringify({
          data: {
            viewer: {
              accounts: [
                {
                  rumPageloadEventsAdaptiveGroups: paths.map((requestPath) => ({
                    count: 5,
                    dimensions: { requestPath },
                    sum: { visits: 1 },
                  })),
                },
              ],
            },
          },
        }),
      )) as unknown as typeof fetch;
  const top = async (postUrl: string, ...paths: string[]) => {
    await storeSiteProfile(fx.auth.db, { ...SINGLE_SITE, postUrl }, null);
    const all = await blogTraffic(fx.publish, fx.ownerGuard, {
      days: 7,
      settings: SETTINGS,
      fetch: rows(...paths),
      now: NOW,
    });
    return all.state === "ok" ? all.topPosts.map((p) => p.title) : all;
  };
  beforeAll(async () => {
    await fx.auth.db.insert(apps).values({ slug: "blog", name: "Blog", inSite: true, blogEnabled: true });
    await fx.auth.db
      .insert(posts)
      .values({ appSlug: "blog", slug: "hello", title: "Hello", date: "2026-12-01", status: "visible" });
  });
  afterAll(() => storeSiteProfile(fx.auth.db, REGISTRY_SITE, null));

  it("are found by the address its setup gives a post", async () => {
    expect(await top("/posts/{slug}/", "/posts/hello/", "/about/", "/gridora/blog/bulk-edit/")).toEqual([
      "Hello",
    ]);
  });
  it("count only when the post is known, on a site with posts right at the root", async () => {
    expect(await top("/{slug}/", "/hello/", "/about/")).toEqual(["Hello"]);
  });
});

describe("blog traffic from Cloudflare Web Analytics", () => {
  it("is not connected when the settings are absent, naming them, and makes no request", async () => {
    const { fetchStub, calls } = stub();
    expect(cloudflareSettingsFrom({})).toBeNull();
    const out = await blogTraffic(fx.publish, fx.ownerGuard, {
      days: 30,
      settings: null,
      fetch: fetchStub,
      now: NOW,
    });
    expect(out).toEqual({
      state: "not_connected",
      missing: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_WEB_ANALYTICS_SITE_TAG"],
    });
    expect(calls).toHaveLength(0);
  });

  it("names only the settings that are missing", () => {
    expect(
      cloudflareSettingsFrom({
        CLOUDFLARE_API_TOKEN: "t",
        CLOUDFLARE_ACCOUNT_ID: "a",
        CLOUDFLARE_API_URL: "https://x.example.com",
      }),
    ).toBeNull();
  });

  it("sends one GraphQL request with the token and site, and counts blog pages per app", async () => {
    const { fetchStub, calls } = stub();
    const out = await blogTraffic(fx.publish, fx.ownerGuard, {
      days: 30,
      settings: SETTINGS,
      fetch: fetchStub,
      now: NOW,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://cloudflare.mock.example.com/client/v4/graphql");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer test-token-value");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.query).toContain("rumPageloadEventsAdaptiveGroups");
    expect(body.variables).toMatchObject({
      accountTag: "acc123",
      siteTag: "site123",
      start: "2026-11-14T07:00:00.000Z",
      end: "2026-12-14T07:00:00.000Z",
    });
    if (out.state !== "ok") throw new Error(out.state);
    expect(out.perApp).toEqual([
      { app: "gridora", name: "Gridora", pageViews: 170, visits: 100 },
      { app: "odoosync", name: "OdooSync", pageViews: 30, visits: 20 },
    ]);
    expect(out.topPosts[0]).toMatchObject({
      app: "gridora",
      title: "Bulk edit prices",
      pageViews: 70,
      path: "/gridora/blog/bulk-edit/",
    });
    expect(out.topPosts.map((p) => p.pageViews)).toEqual([70, 30]);
    expect(out.updatedAt).toEqual(NOW);
  });

  it("serves a second request within the hour from the cache and refetches after it, with the original update time", async () => {
    const { fetchStub, calls } = stub();
    const run = (now: Date) =>
      blogTraffic(fx.publish, fx.ownerGuard, { days: 30, settings: SETTINGS, fetch: fetchStub, now });
    await run(NOW);
    const again = await run(new Date(NOW.getTime() + 59 * 60_000));
    expect(calls).toHaveLength(1);
    if (again.state !== "ok") throw new Error();
    expect(again.updatedAt).toEqual(NOW);
    await run(new Date(NOW.getTime() + 61 * 60_000));
    expect(calls).toHaveLength(2);
  });

  it("limits a scoped member to their apps even when the cache holds every app", async () => {
    const { fetchStub } = stub();
    await blogTraffic(fx.publish, fx.ownerGuard, {
      days: 30,
      settings: SETTINGS,
      fetch: fetchStub,
      now: NOW,
    });
    const scoped = await fx.memberWithRole("scoped@example.com", "editor", ["odoosync"]);
    const out = await blogTraffic(fx.publish, scoped, {
      days: 30,
      settings: SETTINGS,
      fetch: fetchStub,
      now: NOW,
    });
    if (out.state !== "ok") throw new Error();
    expect(out.perApp.map((a) => a.app)).toEqual(["odoosync"]);
    expect(out.topPosts.every((p) => p.app === "odoosync")).toBe(true);
  });

  it("reports an error state, no figures, when Cloudflare refuses", async () => {
    const refuse = (async () =>
      new Response(JSON.stringify({ errors: [{ message: "authentication error" }] }), {
        status: 403,
      })) as typeof fetch;
    const out = await blogTraffic(fx.publish, fx.ownerGuard, {
      days: 30,
      settings: SETTINGS,
      fetch: refuse,
      now: NOW,
    });
    expect(out.state).toBe("error");
    expect(JSON.stringify(out)).not.toContain("test-token-value");
  });

  it("refuses a member without view analytics", async () => {
    const writer = await fx.memberWithRole("writer2@example.com", "writer");
    await expect(blogTraffic(fx.publish, writer, { days: 30, settings: SETTINGS, now: NOW })).rejects.toThrow(
      /analytics/i,
    );
  });
});
