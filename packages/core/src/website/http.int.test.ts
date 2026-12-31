import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { media, members, posts } from "../db/schema";
import type { Db } from "../db/client";
import { newWebsiteState, PLACES, type WebsiteDeps } from "./guard";
import { answerAuthorPicture, answerCategories, answerPicture, answerPost, answerPosts } from "./http";
import { endWebsiteKey, pauseWebsiteAccess } from "./keys";
import { websiteOpenApi } from "./openapi";
import { ask, createWebsiteFixture, type WebsiteFixture } from "./testing";

let fx: WebsiteFixture;
let key: string;
let deps: WebsiteDeps;
beforeAll(async () => {
  fx = await createWebsiteFixture();
  ({ key } = await fx.makeKey("shop", { perMinute: 600 }));
});
afterAll(() => fx.auth.close());
beforeEach(async () => {
  deps = { ...fx.deps, state: newWebsiteState() };
  await fx.auth.db.delete(posts);
  await fx.auth.db.delete(media);
  await fx.auth.temp.sql`delete from rate_limit_counters`;
});

/** A database that says so when anything asks it. */
const untouched = () => {
  const asked: string[] = [];
  const db = new Proxy({} as Db, {
    get(_, name) {
      asked.push(String(name));
      throw new Error("the database was asked");
    },
  });
  return { db, asked };
};
const list = (query = "", k: string | null = key, init: Parameters<typeof ask>[2] = {}) =>
  answerPosts(deps, ask(`shop/posts${query}`, k, init), "shop");
const one = (slug: string, k: string | null = key, app = "shop", init: Parameters<typeof ask>[2] = {}) =>
  answerPost(deps, ask(`${app}/posts/${slug}`, k, init), app, slug);
const picture = (file: string, init: Parameters<typeof ask>[2] = {}, app = "shop") =>
  answerPicture(deps, ask(`${app}/images/${encodeURIComponent(file)}`, null, init), app, file);
const slugs = async (res: Response) =>
  ((await res.json()) as { posts: { slug: string }[] }).posts.map((p) => p.slug);

describe("which posts leave the Studio", () => {
  it("gives visible posts of the key's app and nothing else", async () => {
    await fx.addPost({ slug: "seen" });
    await fx.addPost({ slug: "hidden", status: "hidden" });
    await fx.addPost({ slug: "scheduled", status: "scheduled", scheduledAt: new Date("2027-02-01") });
    await fx.addPost({ slug: "deleted", deletedAt: new Date() });
    await fx.addPost({ slug: "elsewhere", appSlug: "notes" });
    expect(await slugs(await list())).toEqual(["seen"]);

    const none = await Promise.all([
      one("hidden"),
      one("scheduled"),
      one("deleted"),
      one("elsewhere"),
      one("never-there"),
      one("NOT A SLUG"),
      one("elsewhere", key, "notes"),
      one("seen", key, "no-such-app"),
    ]);
    const answers = await Promise.all(
      none.map(async (r) => [r.status, await r.text(), JSON.stringify([...r.headers])]),
    );
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]![0]).toBe(404);
  });

  it("gives the text as last saved and nothing about members", async () => {
    await fx.addPost({
      slug: "seen",
      body: "Saved text",
      draftBody: "UNSAVED text",
      draftFields: { title: "UNSAVED title" },
      reviewNote: "NOTE inside",
      authorId: fx.auth.ownerId,
      authorName: "Olga Owner",
      lastError: "ERROR inside",
      frontMatter: "RAW inside",
    });
    const texts = (await (await one("seen")).text()) + (await (await list()).text());
    expect(texts).toContain("Saved text");
    expect(texts).not.toMatch(/UNSAVED|NOTE|ERROR|RAW|Olga|owner@/);
    expect(texts).not.toContain(fx.auth.ownerId);
  });

  it("names the author only on the website where that is switched on, and never an address", async () => {
    type Named = { posts: { slug: string; author: string | null }[] };
    const names = async (app: string, k: string) => {
      const res = await answerPosts(deps, ask(`${app}/posts`, k), app);
      return Object.fromEntries(((await res.json()) as Named).posts.map((p) => [p.slug, p.author]));
    };
    const { key: notesKey } = await fx.makeKey("notes", { perMinute: 600 });
    await fx.addPost({ slug: "named", authorName: " Olga Owner " });
    await fx.addPost({ slug: "address", authorName: "owner@example.com" });
    await fx.addPost({ slug: "nobody", authorName: "" });
    await fx.addPost({ slug: "other", appSlug: "notes", authorName: "Nadia" });
    expect(await names("shop", key)).toEqual({ named: null, address: null, nobody: null });
    const before = (await one("named")).headers.get("etag");

    await fx.auth.temp.sql`update apps set show_authors = true where slug = 'shop'`;
    try {
      expect(await names("shop", key)).toEqual({ named: "Olga Owner", address: null, nobody: null });
      expect(await names("notes", notesKey)).toEqual({ other: null });
      const after = await one("named");
      expect(after.headers.get("etag")).not.toBe(before);
      expect(((await after.json()) as { post: { author: string } }).post.author).toBe("Olga Owner");
    } finally {
      await fx.auth.temp.sql`update apps set show_authors = false where slug = 'shop'`;
    }
  });

  it("is gone from the very next answer after hiding, and does not follow the Blog switch", async () => {
    const id = await fx.addPost({ slug: "seen" });
    await fx.auth.temp.sql`update apps set blog_enabled = false where slug = 'shop'`;
    expect((await one("seen")).status).toBe(200);
    await fx.changePost(id, { status: "hidden" });
    expect((await one("seen")).status).toBe(404);
    expect(await slugs(await list())).toEqual([]);
  });

  it("works the same with posts on GitHub", async () => {
    await fx.auth.temp.sql`delete from settings where key = 'posts.storage'`;
    await fx.addPost({ slug: "seen", cover: "/blog/x.png" });
    await fx.addPost({ slug: "hidden", status: "hidden" });
    try {
      expect(await slugs(await list())).toEqual(["seen"]);
    } finally {
      await fx.auth.temp.sql`insert into settings (key, value) values ('posts.storage', '"studio"')`;
    }
  });
});

describe("the list", () => {
  it("goes through all pages without missing or repeating a post", async () => {
    const dates = ["2027-01-03", "2027-01-02", "2027-01-02", "2027-01-02", "2027-01-01"];
    for (const [i, date] of dates.entries()) await fx.addPost({ slug: `p${i}`, date });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await list(`?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      const page = (await res.json()) as { posts: { slug: string }[]; nextCursor: string | null };
      expect(page.posts.length).toBeLessThanOrEqual(2);
      seen.push(...page.posts.map((p) => p.slug));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen[0]).toBe("p0");
    expect(seen.at(-1)).toBe("p4");
    expect([...seen].sort()).toEqual(["p0", "p1", "p2", "p3", "p4"]);
  });

  it("is empty without posts, and refuses wrong pages by name", async () => {
    expect(await (await list()).json()).toEqual({ posts: [], nextCursor: null });
    expect((await list("?limit=1")).status).toBe(200);
    expect((await list("?limit=100")).status).toBe(200);
    for (const wrong of ["limit=0", "limit=101", "limit=x", "limit=-1", "limit=", "limit=1.5"]) {
      const res = await list(`?${wrong}`);
      expect([wrong, res.status]).toEqual([wrong, 400]);
      expect(await res.text()).toContain("limit");
    }
    const made = Buffer.from("2027-01-01|0f6c2c1e-0000-4000-8000-000000000000|x").toString("base64url");
    for (const wrong of ["x", made, "%00", "a".repeat(300), ""]) {
      const res = await list(`?cursor=${wrong}`);
      expect([wrong, res.status]).toEqual([wrong, 400]);
      expect(await res.text()).toContain("cursor");
    }
  });
});

describe("categories", () => {
  const categories = (k: string | null = key, app = "shop", init: Parameters<typeof ask>[2] = {}) =>
    answerCategories(deps, ask(`${app}/categories`, k, init), app);

  it("are on every post, null where there is none", async () => {
    await fx.addPost({ slug: "guide", category: "Guides", date: "2027-01-02" });
    await fx.addPost({ slug: "plain", date: "2027-01-01" });
    const { posts: listed } = (await (await list()).json()) as { posts: { category: string | null }[] };
    expect(listed.map((p) => p.category)).toEqual(["Guides", null]);
    expect(await (await one("guide")).json()).toMatchObject({ post: { category: "Guides" } });
  });

  it("are listed by name with the number of visible posts, and nothing of drafts", async () => {
    await fx.auth.temp
      .sql`insert into app_terms (app_slug, kind, name) values ('shop', 'category', 'Set up only')`;
    await fx.addPost({ slug: "a", category: "News" });
    await fx.addPost({ slug: "b", category: "Guides" });
    await fx.addPost({ slug: "c", category: "Guides" });
    await fx.addPost({ slug: "d" });
    await fx.addPost({ slug: "e", category: "Drafts only", status: "hidden" });
    await fx.addPost({ slug: "f", category: "Planned", status: "scheduled" });
    await fx.addPost({ slug: "g", category: "Deleted", deletedAt: new Date() });
    await fx.addPost({ slug: "h", category: "Elsewhere", appSlug: "notes" });
    const res = await categories();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      categories: [
        { name: "Guides", posts: 2 },
        { name: "News", posts: 1 },
      ],
    });
    const etag = res.headers.get("etag")!;
    expect((await categories(key, "shop", { headers: { "if-none-match": etag } })).status).toBe(304);
  });

  it("need a key of that very app", async () => {
    expect((await categories(null)).status).toBe(401);
    const other = await categories(key, "notes");
    expect([other.status, await other.text()]).toEqual([404, await (await one("never-there")).text()]);
    expect((await categories(key, "shop", { method: "POST" })).status).toBe(405);
  });

  it("narrow the list, page by page, to the posts of one", async () => {
    for (let i = 1; i <= 5; i++)
      await fx.addPost({ slug: `p${i}`, date: "2027-01-02", category: i % 2 ? "Tips & tricks" : "News" });
    await fx.addPost({ slug: "hidden", category: "Tips & tricks", status: "hidden" });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await list(`?limit=2&category=Tips%20%26%20tricks${cursor ? `&cursor=${cursor}` : ""}`);
      const page = (await res.json()) as { posts: { slug: string }[]; nextCursor: string | null };
      seen.push(...page.posts.map((p) => p.slug));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.sort()).toEqual(["p1", "p3", "p5"]);
    // Written exactly as in the answer, so the number in the list of categories is right.
    expect(await slugs(await list("?category=news"))).toEqual([]);
    expect(await slugs(await list("?category=Nobody"))).toEqual([]);
  });

  it("are refused by name when it cannot be one", async () => {
    for (const wrong of ["", "%20", "%00", "a%0Ab", "a".repeat(41)]) {
      const res = await list(`?category=${wrong}`);
      expect([wrong, res.status]).toEqual([wrong, 400]);
      expect(await res.text()).toContain("category");
    }
  });
});

describe("one post", () => {
  it("has Markdown and safe HTML with full picture addresses", async () => {
    const p = await fx.addPicture();
    await fx.addPost({
      slug: "seen",
      cover: p.src,
      coverAlt: "Shelves",
      body: `<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n![Two shelves](${p.src})\n\n![Gone](/images/shop/gone-00000000.png)`,
    });
    const { post } = (await (await one("seen")).json()) as { post: Record<string, unknown> };
    const url = `https://studio.example.com/api/content/v1/shop/images/${p.file}`;
    expect(post.cover).toEqual({ url, alt: "Shelves", width: 800, height: 450 });
    expect(post.markdown).toContain(`![Two shelves](${url})`);
    expect(post.html).toContain(`<img src="${url}" alt="Two shelves"`);
    expect(post.html).toContain("&lt;script&gt;");
    expect(post.html).toContain("Gone");
    expect(post.html).not.toMatch(/<script|javascript:alert\(1\)"/);
  });

  it("has the options of a link in its HTML, and nothing on a link without any", async () => {
    const chosen =
      '<a href="https://example.com" target="_blank" rel="noopener nofollow sponsored ugc">partner</a>';
    await fx.addPost({ slug: "seen", body: `Our ${chosen} and [a source](https://example.org).` });
    const { post } = (await (await one("seen")).json()) as { post: { html: string; markdown: string } };
    expect(post.html).toBe(`<p>Our ${chosen} and <a href="https://example.org">a source</a>.</p>\n`);
    expect(post.markdown).toContain(chosen);
  });

  it("has the schema markup as data, and null without any or with one that cannot be read", async () => {
    const faq = { "@context": "https://schema.org", "@type": "FAQPage" };
    const schemaOf = async (slug: string) =>
      ((await (await one(slug)).json()) as { post: { schema: unknown } }).post.schema;
    await fx.addPost({ slug: "with", schemaMarkup: JSON.stringify(faq) });
    await fx.addPost({ slug: "without" });
    await fx.addPost({ slug: "broken", schemaMarkup: "{" });
    expect(await schemaOf("with")).toEqual([faq]);
    expect(await schemaOf("without")).toBeNull();
    expect(await schemaOf("broken")).toBeNull();
  });

  it("has a table of contents in its HTML once the writer asks for it, under another mark", async () => {
    const id = await fx.addPost({ slug: "seen", body: "## One\n\n## Two" });
    const before = await one("seen");
    const etag = before.headers.get("etag")!;
    expect(((await before.json()) as { post: { html: string } }).post.html).toBe(
      "<h2>One</h2>\n<h2>Two</h2>\n",
    );
    await fx.changePost(id, { showContents: true });
    const after = await one("seen", key, "shop", { headers: { "if-none-match": etag } });
    expect(after.status).toBe(200);
    const { post } = (await after.json()) as { post: { html: string; markdown: string } };
    expect(post.html).toContain('<li><a href="#two">Two</a></li>');
    expect(post.markdown).toBe("## One\n\n## Two");
  });

  it("answers 304 while nothing changed and 200 after a save", async () => {
    const id = await fx.addPost({ slug: "seen", body: "One" });
    const first = await one("seen");
    const etag = first.headers.get("etag")!;
    expect(first.headers.get("cache-control")).toBe("private, no-cache");
    expect(first.headers.get("vary")).toBe("Authorization");
    for (const mark of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const same = await one("seen", key, "shop", { headers: { "if-none-match": mark } });
      expect([same.status, await same.text()]).toEqual([304, ""]);
    }
    const listTag = (await list()).headers.get("etag")!;
    expect((await list("", key, { headers: { "if-none-match": listTag } })).status).toBe(304);
    await fx.changePost(id, { body: "Two", updatedAt: new Date("2027-01-11") });
    const after = await one("seen", key, "shop", { headers: { "if-none-match": etag } });
    expect(after.status).toBe(200);
    expect(after.headers.get("etag")).not.toBe(etag);
    expect((await list("", key, { headers: { "if-none-match": listTag } })).status).toBe(200);
  });
});

describe("the day of the update", () => {
  const days = async () =>
    (
      (await (await list()).json()) as { posts: { slug: string; date: string; updatedOn: string | null }[] }
    ).posts.map((p) => [p.slug, p.date, p.updatedOn]);

  it("is sent when it is after the date of the post, in the time zone of the Studio", async () => {
    // 23:30 in London is the next day in Berlin.
    const late = new Date("2027-01-20T23:30:00Z");
    await fx.addPost({ slug: "a", date: "2027-01-05", contentUpdatedAt: late });
    await fx.addPost({ slug: "b", date: "2027-01-04" });
    await fx.addPost({ slug: "c", date: "2027-01-03", contentUpdatedAt: new Date("2027-01-03T10:00:00Z") });
    await fx.addPost({ slug: "d", date: "2027-01-02", contentUpdatedAt: new Date("2026-12-30T10:00:00Z") });
    const rest = [
      ["b", "2027-01-04", null],
      ["c", "2027-01-03", null],
      ["d", "2027-01-02", null],
    ];
    expect(await days()).toEqual([["a", "2027-01-05", "2027-01-20"], ...rest]);
    deps = { ...deps, startZone: "Europe/Berlin" };
    expect(await days()).toEqual([["a", "2027-01-05", "2027-01-21"], ...rest]);
    const { post } = (await (await one("a")).json()) as { post: { updatedOn: string } };
    expect(post.updatedOn).toBe("2027-01-21");
  });
});

describe("the author", () => {
  const FILE = "5b0c1f7e-0000-4000-8000-00000000a001";
  type Author = { author: string | null; authorBio: string | null; authorPicture: { url: string } | null };
  const author = async (): Promise<Author> => {
    const { post } = (await (await one("seen")).json()) as { post: Author };
    return { author: post.author, authorBio: post.authorBio, authorPicture: post.authorPicture };
  };
  const face = (file = `${FILE}.webp`, app = "shop") =>
    answerAuthorPicture(deps, ask(`${app}/authors/${file}`), app, file);
  const change = (values: Partial<typeof members.$inferInsert>) =>
    fx.auth.db.update(members).set(values).where(eq(members.id, fx.auth.ownerId));
  const nobody = { author: null, authorBio: null, authorPicture: null };
  let id: string;

  beforeEach(async () => {
    const image = `avatars/${fx.auth.ownerId}/${FILE}.webp`;
    fx.files.set(image, Buffer.from("a face"));
    await change({ name: "Olga Owner", bio: "Runs the shop.", image, status: "active" });
    await fx.auth.temp.sql`update apps set show_authors = true where slug = 'shop'`;
    id = await fx.addPost({ slug: "seen", authorId: fx.auth.ownerId, authorName: "owner@example.com" });
  });
  afterAll(async () => {
    await change({ name: "", bio: "", image: null, status: "active" });
    await fx.auth.temp.sql`update apps set show_authors = false`;
  });

  it("comes with the name of the account, bio and a picture that needs no key and names no member", async () => {
    const url = `https://studio.example.com/api/content/v1/shop/authors/${FILE}.webp`;
    expect(await author()).toEqual({
      author: "Olga Owner",
      authorBio: "Runs the shop.",
      authorPicture: { url, width: 256, height: 256 },
    });
    const texts = (await (await one("seen")).text()) + (await (await list()).text());
    expect(texts).not.toContain(fx.auth.ownerId);
    expect(texts).not.toContain("owner@");
    const res = await face();
    expect([res.status, await res.text()]).toEqual([200, "a face"]);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/webp",
      "cache-control": "public, max-age=86400",
      "x-content-type-options": "nosniff",
    });
    expect((await face(undefined, "notes")).status).toBe(404);
    expect(deps.state.sending.inUse).toBe(0);
  });

  it.each([
    [
      "the website may not name authors",
      () => fx.auth.temp.sql`update apps set show_authors = false`,
      nobody,
    ],
    [
      "there is no bio",
      () => change({ bio: "  " }),
      { author: "Olga Owner", authorBio: null, authorPicture: null },
    ],
    ["the account has no name", () => change({ name: "" }), nobody],
    ["the name is an address", () => change({ name: "olga@example.com" }), nobody],
    ["the member was suspended", () => change({ status: "suspended" }), nobody],
  ])("shows neither bio nor picture when %s", async (_, before, answer) => {
    await before();
    expect(await author()).toEqual(answer);
    expect((await face()).status).toBe(404);
  });

  it("keeps the name on the post of somebody who has left", async () => {
    await fx.changePost(id, { authorName: "Olga Owner" });
    await change({ status: "suspended", name: "Somebody" });
    expect(await author()).toEqual({ ...nobody, author: "Olga Owner" });
  });

  it("has a picture only while a visible post of the website is by them", async () => {
    const never = await (await picture("never-00000000.png")).text();
    for (const wrong of ["never.webp", `${FILE}.png`, `../${FILE}.webp`, `${fx.auth.ownerId}.webp`]) {
      const res = await face(wrong);
      expect([wrong, res.status, await res.text()]).toEqual([wrong, 404, never]);
    }
    await fx.changePost(id, { status: "hidden" });
    expect((await face()).status).toBe(404);
    await fx.changePost(id, { status: "visible" });
    await fx.auth.temp.sql`update apps set show_authors = false where slug = 'shop'`;
    expect((await face()).status).toBe(404);
  });
});

describe("pictures", () => {
  it("are given while a visible post shows them, with headers that keep them pictures", async () => {
    const [cover, inText] = [
      await fx.addPicture(),
      await fx.addPicture({ mimeType: "image/png", appSlug: null }),
    ];
    const id = await fx.addPost({ slug: "seen", cover: cover.src, body: `![x](${inText.src})` });
    const res = await picture(cover.file);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("picture bytes");
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "content-type": "image/webp",
      "content-length": "13",
      "cache-control": "public, max-age=86400",
      "x-content-type-options": "nosniff",
    });
    const second = await picture(inText.file);
    expect([second.headers.get("content-type"), await second.text()]).toEqual(["image/png", "picture bytes"]);
    expect((await picture(cover.file, {}, "notes")).status).toBe(404);
    const etag = res.headers.get("etag")!;
    expect((await picture(cover.file, { headers: { "if-none-match": etag } })).status).toBe(304);
    const head = await picture(cover.file, { method: "HEAD" });
    expect([head.status, await head.text()]).toEqual([200, ""]);
    await fx.changePost(id, { status: "hidden" });
    expect((await picture(cover.file, { headers: { "if-none-match": etag } })).status).toBe(404);
    expect(deps.state.sending.inUse).toBe(0);
  });

  it("are not given for drafts, other kinds of files or other paths", async () => {
    const p = await fx.addPicture();
    const svg = await fx.addPicture({ mimeType: "image/svg+xml", fileName: "a.svg" });
    const video = await fx.addPicture({ mimeType: "video/mp4", fileName: "a.mp4" });
    const deleted = await fx.addPicture({ deletedAt: new Date() });
    await fx.addPost({ slug: "draft", status: "hidden", cover: p.src });
    await fx.addPost({ slug: "planned", status: "scheduled", body: `![x](${p.src})` });
    await fx.addPost({ slug: "editing", draftBody: `![x](${p.src})` });
    await fx.addPost({ slug: "seen", body: `![a](${svg.src}) ![b](${video.src}) ![c](${deleted.src})` });
    const never = await (await picture("never-00000000.png")).text();
    for (const file of [p.file, svg.file, video.file, deleted.file, `../${p.file}`, "..", "a/b.png", ""]) {
      const res = await picture(file);
      expect([file, res.status, await res.text()]).toEqual([file, 404, never]);
    }
  });

  it("give back their bytes when a browser stops in the middle", async () => {
    const p = await fx.addPicture();
    fx.files.set(
      (await fx.auth.db.select().from(media).where(eq(media.id, p.id)))[0]!.storageKey,
      Buffer.alloc(200_000),
    );
    await fx.addPost({ slug: "seen", cover: p.src });
    const reader = (await picture(p.file)).body!.getReader();
    await reader.read();
    expect(deps.state.sending.inUse).toBeGreaterThan(0);
    await reader.cancel();
    expect(deps.state.sending.inUse).toBe(0);
  });

  it("are limited to 300 a minute for one address, by /64 for IPv6, and for nobody when it is not known", async () => {
    const go = (ip: string) => picture("never-00000000.png", { ip });
    for (let i = 0; i < 300; i++) deps.state.pictures.add("2001:db8:1:2::/64", fx.auth.clock.now.getTime());
    const res = await go("2001:db8:1:2:aaaa::9");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await go("2001:db8:1:3::9")).status).toBe(404);
    deps = { ...deps, trustProxy: false };
    expect((await go("2001:db8:1:2:aaaa::9")).status).toBe(404);
  });
});

describe("who is refused, in this order", () => {
  it("other methods, before anything is counted", async () => {
    const { db } = untouched();
    deps = { ...deps, db };
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      for (const res of [await list("", key, { method }), await picture("a-00000000.png", { method })]) {
        expect([method, res.status, res.headers.get("allow")]).toEqual([method, 405, "GET, HEAD"]);
        expect(res.headers.get("access-control-allow-origin")).toBeNull();
      }
    }
    expect(deps.state.keys.size).toBe(0);
  });

  it("no key, a key in the address, a cookie, a member's token and made-up keys, without the database", async () => {
    const { db, asked } = untouched();
    deps = { ...deps, db };
    const answers = [
      await list("", null),
      await list(`?key=${key}&access_token=${key}`, null),
      await list("", null, { headers: { cookie: "studio_session=abc" } }),
      await list("", "ivz_pat_0123456789012345678901234567890123456789012"),
      await list("", `${key.slice(0, -1)}${key.endsWith("A") ? "B" : "A"}`),
      await list("", "ivz_web_madeup"),
    ];
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
    }
    expect(asked).toEqual([]);
  });

  it("an address after 30 wrong keys, even with a good one, for a quarter of an hour", async () => {
    for (let i = 0; i < 30; i++) expect((await list("", `ivz_web_wrong${i}000`)).status).toBe(401);
    const real = deps.db;
    const { db } = untouched();
    deps = { ...deps, db };
    const res = await list();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("900");
    deps = { ...deps, db: real };
    expect((await list("", key, { ip: "203.0.113.10" })).status).toBe(200);
    // Whoever has no key at all is not guessing.
    expect((await list("", null, { ip: "203.0.113.10" })).status).toBe(401);
    expect(deps.state.wrong.hits("203.0.113.10", fx.auth.clock.now.getTime())).toBe(0);
    const later = new Date(fx.auth.clock.now.getTime() + 15 * 60_000);
    deps = { ...deps, now: () => later };
    expect((await list()).status).toBe(200);
  });

  it("nobody for what another did when the address is not known", async () => {
    deps = { ...deps, trustProxy: false };
    for (let i = 0; i < 40; i++) await list("", `ivz_web_wrong${i}000`);
    expect((await list()).status).toBe(200);
  });

  it("the 121st request of a key, without touching other keys", async () => {
    const [limited, other] = [await fx.makeKey(), await fx.makeKey()];
    for (let i = 0; i < 120; i++) expect((await list("", limited.key)).status).toBe(200);
    const { db } = untouched();
    const refused = await answerPosts({ ...deps, db }, ask("shop/posts", limited.key), "shop");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await list("", other.key)).status).toBe(200);
    // Another process has its own memory and shares only the count in the database.
    const second = { ...deps, state: newWebsiteState() };
    expect((await answerPosts(second, ask("shop/posts", limited.key), "shop")).status).toBe(429);
    const next = new Date(fx.auth.clock.now.getTime() + 60_000);
    deps = { ...deps, now: () => next };
    expect((await list("", limited.key)).status).toBe(200);
  });

  it("an ended key, a key past its day, and everybody during a pause", async () => {
    await fx.addPost({ slug: "seen" });
    const p = await fx.addPicture();
    await fx.addPost({ slug: "with-picture", cover: p.src });
    const ending = await fx.makeKey();
    expect((await list("", ending.key)).status).toBe(200);
    await endWebsiteKey(fx.auth.deps, fx.owner, ending.id);
    expect((await list("", ending.key)).status).toBe(401);

    await pauseWebsiteAccess(fx.auth.db, fx.owner, true);
    try {
      for (const res of [await list(), await one("seen"), await picture(p.file)]) {
        expect(res.status).toBe(503);
        expect(res.headers.get("retry-after")).toBe("60");
      }
    } finally {
      await pauseWebsiteAccess(fx.auth.db, fx.owner, false);
    }
    expect((await list()).status).toBe(200);
    expect((await picture(p.file)).status).toBe(200);
  });
});

describe("under load", () => {
  /** Holds every request at its first query until `go` is called. */
  function holding() {
    let go = () => {};
    const gate = new Promise<void>((resolve) => (go = resolve));
    const real = fx.deps.db;
    const slow = (next: () => unknown) => ({
      from: () => ({ where: () => gate.then(() => next()) }),
    });
    return { go, db: { ...real, select: () => slow(() => []) } as unknown as Db };
  }

  it("answers the 21st request at once, and takes the next when a place is free", async () => {
    const real = deps.db;
    const { go, db } = holding();
    deps = { ...deps, db };
    const waiting = Array.from({ length: PLACES }, () => list());
    const res = await list();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("2");
    expect(deps.state.postPlaces.inUse).toBe(PLACES);
    // Pictures have places of their own.
    deps = { ...deps, db: real };
    expect((await picture("never-00000000.png")).status).toBe(404);
    go();
    await Promise.all(waiting);
    expect(deps.state.postPlaces.inUse).toBe(0);
    expect((await list()).status).toBe(200);
  });

  it("ends a slow request with 503 and keeps its place until the work has ended", async () => {
    const { go, db } = holding();
    deps = { ...deps, db, requestMs: 20 };
    const res = await list();
    expect(res.status).toBe(503);
    expect(deps.state.postPlaces.inUse).toBe(1);
    go();
    await vi.waitFor(() => expect(deps.state.postPlaces.inUse).toBe(0));
  });

  it("gives the place back after an error, and refuses when requests cannot be counted", async () => {
    deps = { ...deps, db: untouched().db };
    const res = await list();
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("database");
    expect(deps.state.postPlaces.inUse).toBe(0);
    await fx.auth.temp.sql`alter table rate_limit_counters rename to counters_away`;
    try {
      deps = { ...deps, db: fx.deps.db };
      expect((await list()).status).toBe(503);
    } finally {
      await fx.auth.temp.sql`alter table counters_away rename to rate_limit_counters`;
    }
  });
});

describe("the description", () => {
  it("names nothing of this Studio but its address", () => {
    const text = JSON.stringify(websiteOpenApi("https://studio.example.com/"));
    expect(text).toContain("https://studio.example.com/api/content/v1");
    expect(text).not.toMatch(/shop|notes|ivz_web_[A-Za-z0-9]/);
  });
});
