import { cleanUpDocs } from "@studio/core/docs/cleanup";
import { keepQuietVersions } from "@studio/core/docs/versions";
import { logger } from "@studio/core/logging/logger";
import type { JobContext, JobModule } from "./types";

export const DOC_VERSIONS = "doc-versions";
export const DOCS_CLEANUP = "docs-cleanup";

const db = (ctx: JobContext) => ctx.accounts?.db ?? ctx.media?.db ?? null;
const skip = (ctx: JobContext) => (db(ctx) ? null : "no database for it");

export function docJobs(): JobModule[] {
  return [
    {
      name: DOC_VERSIONS,
      queue: { retryLimit: 0, expireInSeconds: 60 },
      schedule: { cron: "* * * * *", options: { tz: "UTC" } },
      skip,
      async handle(ctx) {
        await keepQuietVersions(db(ctx)!, new Date());
      },
    },
    {
      name: DOCS_CLEANUP,
      queue: { retryLimit: 0, expireInSeconds: 600 },
      schedule: { cron: "40 * * * *", options: { tz: "UTC" } },
      skip,
      async handle(ctx) {
        const report = await cleanUpDocs(db(ctx)!, new Date());
        logger().info({ event: "docs.cleaned_up", ...report }, "old docs cleaned up");
      },
    },
  ];
}
