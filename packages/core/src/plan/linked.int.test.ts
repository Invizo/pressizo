import { afterAll, beforeAll, expect, it } from "vitest";
import { apps, posts, socialPosts } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { linkedPosts } from "./linked";

let fx: AuthFixture;
beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db
    .insert(apps)
    .values({ slug: "gridora", name: "Gridora", blogEnabled: true, socialEnabled: true });
});
afterAll(() => fx.close());

it("tells where the posts made from ideas stand", async () => {
  const at = new Date("2027-03-14T08:00:00.000Z");
  const [blog] = await fx.db
    .insert(posts)
    .values({
      appSlug: "gridora",
      slug: "a",
      title: "A",
      date: "2027-03-14",
      status: "scheduled",
      scheduledAt: at,
    })
    .returning();
  const [social] = await fx.db
    .insert(socialPosts)
    .values({ mainText: "Hi", authorName: "Owner" })
    .returning();
  const found = await linkedPosts(fx.db, [
    { postId: blog!.id, socialPostId: null },
    { postId: null, socialPostId: social!.id },
    { postId: null, socialPostId: null },
  ]);
  expect(found.blog.get(blog!.id)).toEqual({ status: "scheduled", at });
  expect(found.social.get(social!.id)).toEqual({ status: "draft", at: null });
});

it("asks the database nothing when no idea has a post", async () => {
  const found = await linkedPosts(fx.db, [{ postId: null, socialPostId: null }]);
  expect(found.blog.size + found.social.size).toBe(0);
});
