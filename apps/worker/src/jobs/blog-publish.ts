import { posts } from "@studio/core/db/schema";
import { acceptRequestId, withRequestId } from "@studio/core/logging/context";
import { logger } from "@studio/core/logging/logger";
import { eq } from "drizzle-orm";
import { listDuePosts, publishDuePost } from "@studio/github/blog/visibility";
import type { JobModule } from "./types";

/** Every minute: finds scheduled posts whose time has come and queues one publish job for each. */
export const BLOG_PUBLISH_SWEEP = "blog-publish-sweep";
/** One scheduled post: commits `draft: false`. Retried with backoff; the last failure shows "Failed to publish". */
export const BLOG_PUBLISH_POST = "blog-publish-post";

/** About two hours of retries: 2 min, 4, 8, 16, 32 (then capped), covering a GitHub outage at the scheduled time. */
export const PUBLISH_RETRY = {
  retryLimit: 5,
  retryDelay: 120,
  retryBackoff: true,
  retryDelayMax: 1800,
} as const;

export function blogPublishJobs(
  retry: {
    retryLimit: number;
    retryDelay: number;
    retryBackoff: boolean;
    retryDelayMax?: number;
  } = PUBLISH_RETRY,
): JobModule[] {
  const skip = (ctx: { blog: unknown }) =>
    ctx.blog ? null : "posts have no place yet: no GitHub App, and they are not kept in the Studio";
  const sweep: JobModule = {
    name: BLOG_PUBLISH_SWEEP,
    queue: { retryLimit: 0, expireInSeconds: 120 },
    schedule: { cron: "* * * * *" },
    poll: true,
    skip,
    async handle(ctx, boss) {
      const due = await listDuePosts(ctx.blog!.db, ctx.blog!.now ? ctx.blog!.now() : new Date());
      for (const post of due) {
        // One job per post: the singleton key keeps a slow publish from being queued twice.
        await boss.send(BLOG_PUBLISH_POST, { postId: post.id }, { singletonKey: post.id });
      }
      if (due.length > 0) ctx.log(`${BLOG_PUBLISH_SWEEP}: queued ${due.length} post(s)`);
    },
  };
  const publish: JobModule<{ postId: string }> = {
    name: BLOG_PUBLISH_POST,
    queue: { ...retry, expireInSeconds: 300 },
    skip,
    async handle(ctx, _boss, jobs) {
      for (const job of jobs) {
        const final = job.retryCount >= retry.retryLimit;
        const [row] = await ctx
          .blog!.db.select({ requestId: posts.requestId })
          .from(posts)
          .where(eq(posts.id, job.data.postId));
        await withRequestId(acceptRequestId(row?.requestId ?? job.id), async () => {
          const result = await publishDuePost(ctx.blog!, job.data.postId, {
            finalAttempt: final,
            retried: job.retryCount > 0,
          });
          const bad = result.done === "retry" || result.done === "failed";
          logger()[bad ? "warn" : "info"](
            {
              event: "blog.publish",
              postId: job.data.postId,
              jobId: job.id,
              attempt: job.retryCount + 1,
              result: result.done,
              reason: "reason" in result ? result.reason : undefined,
            },
            "blog publish handled",
          );
          // A failure that may still be fixed by waiting is thrown so pg-boss retries it later.
          if (result.done === "retry") throw new Error(result.reason);
        });
      }
    },
  };
  return [sweep, publish as JobModule];
}
