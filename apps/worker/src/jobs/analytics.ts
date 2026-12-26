import { collectMetrics, snapshotFollowers } from "@studio/networks/analytics/collect";
import type { JobContext, JobModule } from "./types";

/** Every 10 minutes: takes the 1 hour, 24 hour and 7 day metric readings that have come due after publishing. */
export const ANALYTICS_METRICS = "analytics-metrics";
/** Hourly: stores today's follower count for each account that has none yet (so a day missed while down is made up the same day). */
export const ANALYTICS_FOLLOWERS = "analytics-followers";

const skip = (ctx: JobContext) => (ctx.accounts ? null : "account settings are not available");

/** Social analytics collection. Both jobs are safe to repeat: a reading or a day is stored once. */
export function analyticsJobs(): JobModule[] {
  const metrics: JobModule = {
    name: ANALYTICS_METRICS,
    queue: { retryLimit: 0, expireInSeconds: 600 },
    schedule: { cron: "*/10 * * * *" },
    skip,
    async handle(ctx) {
      const r = await collectMetrics(ctx.accounts!, { log: ctx.log });
      if (r.taken + r.skippedAccounts > 0)
        ctx.log(
          `${ANALYTICS_METRICS}: stored ${r.taken} (${r.unavailable} unavailable), skipped ${r.skippedAccounts} account(s)`,
        );
    },
  };
  const followers: JobModule = {
    name: ANALYTICS_FOLLOWERS,
    queue: { retryLimit: 1, retryDelay: 300, expireInSeconds: 1800 },
    schedule: { cron: "7 * * * *" },
    skip,
    async handle(ctx) {
      const r = await snapshotFollowers(ctx.accounts!, { zone: ctx.timeZone, log: ctx.log });
      if (r.stored + r.skippedAccounts > 0)
        ctx.log(
          `${ANALYTICS_FOLLOWERS}: stored ${r.stored}, not provided ${r.notProvided}, skipped ${r.skippedAccounts}`,
        );
    },
  };
  return [metrics, followers];
}
