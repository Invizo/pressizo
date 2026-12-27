import { socialDeliveries } from "@studio/core/db/schema";
import { acceptRequestId, withRequestId } from "@studio/core/logging/context";
import { logger } from "@studio/core/logging/logger";
import { eq } from "drizzle-orm";
import { commentOne, dueCommentIds } from "@studio/networks/publishing/comment";
import { deliverOne, dueDeliveryIds } from "@studio/networks/publishing/deliver";
import type { PublishDeps } from "@studio/networks/publishing/types";
import type { JobContext, JobModule } from "./types";

/** Every minute: finds deliveries that are due (and `sending` rows a dead worker left) and queues one job for each. */
export const SOCIAL_PUBLISH_SWEEP = "social-publish-sweep";
/** One post to one account. The singleton key is the delivery id, so it is never queued or running twice. */
export const SOCIAL_PUBLISH_DELIVERY = "social-publish-delivery";

/** The first comment under one published post. The singleton key is the delivery id. */
export const SOCIAL_COMMENT = "social-comment";

const skip = (ctx: JobContext) =>
  ctx.accounts && ctx.media ? null : "account settings or media storage are not available";

const depsOf = (ctx: JobContext, extra: Partial<PublishDeps> = {}): PublishDeps => ({
  accounts: ctx.accounts!,
  media: ctx.media!,
  ...extra,
});

/**
 * Social publishing jobs. Retries with backoff are handled by the delivery's own `next_attempt_at` (see
 * deliverOne), not by pg-boss, so the schedule is visible in the database and survives a queue purge. pg-boss
 * retries only unexpected crashes, which the recovery path in deliverOne handles safely.
 */
export function socialPublishJobs(options: Partial<PublishDeps> = {}): JobModule[] {
  const sweep: JobModule = {
    name: SOCIAL_PUBLISH_SWEEP,
    queue: { retryLimit: 0, expireInSeconds: 120 },
    schedule: { cron: "* * * * *" },
    poll: true,
    skip,
    async handle(ctx, boss) {
      const ids = await dueDeliveryIds(depsOf(ctx, options));
      for (const deliveryId of ids)
        await boss.send(SOCIAL_PUBLISH_DELIVERY, { deliveryId }, { singletonKey: deliveryId });
      if (ids.length > 0) ctx.log(`${SOCIAL_PUBLISH_SWEEP}: queued ${ids.length} delivery(ies)`);
      const comments = await dueCommentIds(depsOf(ctx, options));
      for (const deliveryId of comments)
        await boss.send(SOCIAL_COMMENT, { deliveryId }, { singletonKey: deliveryId });
      if (comments.length > 0) ctx.log(`${SOCIAL_PUBLISH_SWEEP}: queued ${comments.length} first comment(s)`);
    },
  };
  const deliver: JobModule<{ deliveryId: string }> = {
    name: SOCIAL_PUBLISH_DELIVERY,
    // `exclusive`: at most one job per singleton key is queued or running. A video upload may take minutes.
    queue: { policy: "exclusive", retryLimit: 2, retryDelay: 60, expireInSeconds: 1800 },
    skip,
    async handle(ctx, _boss, jobs) {
      for (const job of jobs) {
        const deps = depsOf(ctx, options);
        const [row] = await deps.media.db
          .select({ requestId: socialDeliveries.requestId })
          .from(socialDeliveries)
          .where(eq(socialDeliveries.id, job.data.deliveryId));
        // The web request that queued the delivery; older deliveries get the job's own ID.
        const requestId = acceptRequestId(row?.requestId ?? job.id);
        await withRequestId(requestId, async () => {
          const out = await deliverOne(deps, job.data.deliveryId);
          const bad = out.done === "failed" || out.done === "retry";
          logger()[bad ? "warn" : "info"](
            {
              event: "social.delivery",
              deliveryId: job.data.deliveryId,
              jobId: job.id,
              result: out.done,
              reason: "reason" in out ? out.reason : undefined,
              why: "why" in out ? out.why : undefined,
            },
            "social delivery handled",
          );
        });
      }
    },
  };
  const comment: JobModule<{ deliveryId: string }> = {
    name: SOCIAL_COMMENT,
    // No retry by pg-boss: the sweep takes up what is due, and what a dead worker left behind.
    queue: { policy: "exclusive", retryLimit: 0, expireInSeconds: 300 },
    skip,
    async handle(ctx, _boss, jobs) {
      for (const job of jobs) {
        const out = await commentOne(depsOf(ctx, options), job.data.deliveryId);
        const bad = out.done === "failed" || out.done === "retry";
        logger()[bad ? "warn" : "info"](
          {
            event: "social.comment",
            deliveryId: job.data.deliveryId,
            jobId: job.id,
            result: out.done,
            reason: "reason" in out ? out.reason : undefined,
            why: "why" in out ? out.why : undefined,
          },
          "first comment handled",
        );
      }
    },
  };
  return [sweep, deliver as JobModule, comment as JobModule];
}
