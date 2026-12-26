import { inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { posts, socialPosts } from "../db/schema";

type Links = { postId: string | null; socialPostId: string | null };
const ids = (values: (string | null)[]) => values.filter((v): v is string => v !== null);

/** Where the posts made from these ideas stand, by post id, so the plan can say it beside each idea. */
export async function linkedPosts(db: Db, ideas: readonly Links[]) {
  const blogIds = ids(ideas.map((i) => i.postId));
  const socialIds = ids(ideas.map((i) => i.socialPostId));
  const [blog, social] = await Promise.all([
    blogIds.length === 0
      ? []
      : db
          .select({ id: posts.id, status: posts.status, at: posts.scheduledAt })
          .from(posts)
          .where(inArray(posts.id, blogIds)),
    socialIds.length === 0
      ? []
      : db
          .select({ id: socialPosts.id, status: socialPosts.status, at: socialPosts.scheduledAt })
          .from(socialPosts)
          .where(inArray(socialPosts.id, socialIds)),
  ]);
  return {
    blog: new Map(blog.map(({ id, status, at }) => [id, { status, at }])),
    social: new Map(social.map(({ id, status, at }) => [id, { status, at }])),
  };
}
