import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apps, media, posts } from "../db/schema";
import { blogFileName } from "../media/names";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { REGISTRY_SITE } from "../testing/site";
import { checkPost as check, resolveBlogImages } from "./check-db";
import type { PostFields } from "./draft";

type Input = Omit<Parameters<typeof check>[1], "site" | "saved">;
const checkPost = (db: Parameters<typeof check>[0], input: Input) =>
  check(db, { ...input, site: REGISTRY_SITE, saved: null });

let fx: AuthFixture;
let good = "";
let big = "";
let bare = "";
let shared = "";
let selfId = "";
const fields: PostFields = {
  title: "T",
  slug: "mine",
  description: "d",
  date: "2027-01-05",
  cover: "",
  coverAlt: "",
  seoTitle: "",
  canonicalUrl: "",
  focusKeyword: "",
  schemaMarkup: "",
  showContents: false,
  tags: [],
  category: "",
  sites: [],
};

beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", blogEnabled: true },
    { slug: "other", name: "Other", blogEnabled: true },
  ]);
  const mk = async (app: string | null, fileName: string, sizeBytes: number, description: string) => {
    const [r] = await fx.db
      .insert(media)
      .values({
        appSlug: app,
        storageKey: `k/${fileName}-${Math.random()}`,
        fileName,
        mimeType: "image/jpeg",
        sizeBytes,
        description,
      })
      .returning();
    return app === null ? blogFileName(r!) : `/blog/${app}/${blogFileName(r!)}`;
  };
  good = await mk("gridora", "good.jpg", 1000, "A good image");
  big = await mk("gridora", "big.jpg", 1_048_577, "Big");
  bare = await mk("gridora", "bare.jpg", 1000, "");
  shared = await mk(null, "shared.jpg", 1000, "For every app");
  const [a] = await fx.db
    .insert(posts)
    .values({ appSlug: "gridora", slug: "taken", date: "2027-01-05" })
    .returning();
  const [b] = await fx.db
    .insert(posts)
    .values({ appSlug: "gridora", slug: "mine", date: "2027-01-05" })
    .returning();
  selfId = b!.id;
  void a;
});
afterAll(() => fx.close());

describe("checkPost", () => {
  it("accepts a post whose images are uploaded, small and described", async () => {
    const { problems } = await checkPost(fx.db, {
      postId: selfId,
      app: "gridora",
      fields,
      body: `![Good](${good})`,
    });
    expect(problems).toEqual([]);
  });
  it("suggests a free slug when another post of the app has the address", async () => {
    const { problems } = await checkPost(fx.db, {
      postId: selfId,
      app: "gridora",
      fields: { ...fields, slug: "taken" },
      body: "",
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ code: "slug_taken", suggestion: "taken-2" });
  });
  it("lets the same slug live in another app", async () => {
    const { problems } = await checkPost(fx.db, {
      postId: null,
      app: "other",
      fields: { ...fields, slug: "taken" },
      body: "",
    });
    expect(problems).toEqual([]);
  });
  it("blocks an oversized image, an undescribed one and one that is not in the library", async () => {
    const body = `![A](${big})\n\n![B](${bare})\n\n![C](/blog/gridora/missing-deadbeef.jpg)`;
    const { problems } = await checkPost(fx.db, { postId: selfId, app: "gridora", fields, body });
    expect(problems.map((p) => p.code).sort()).toEqual([
      "image_no_description",
      "image_not_in_library",
      "image_too_large",
    ]);
  });
  it("accepts a shared image in a post of any app, under that app's address", async () => {
    for (const app of ["gridora", "other"]) {
      const cover = `/blog/${app}/${shared}`;
      const { problems, images } = await checkPost(fx.db, {
        postId: null,
        app,
        fields: { ...fields, slug: "shared-cover", cover, coverAlt: "Shelves" },
        body: "",
      });
      expect(problems, app).toEqual([]);
      expect([...images.keys()]).toEqual([cover]);
    }
  });
  it("does not resolve another app's image", async () => {
    const map = await resolveBlogImages(fx.db, REGISTRY_SITE, "other", [good]);
    expect(map.size).toBe(0);
  });
});
