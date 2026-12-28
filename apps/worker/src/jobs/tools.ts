import { cleanUpChats } from "@studio/core/assistant/store";
import { cleanUpTools } from "@studio/core/tools/cleanup";
import { cleanUpWebsiteCounts } from "@studio/core/website/usage";
import { logger } from "@studio/core/logging/logger";
import type { JobModule } from "./types";

/** Every hour: old repeat keys, used codes, ended tokens, unused connections, apps nobody allowed, old numbers of website keys, and old chats with the assistant. */
export const TOOLS_CLEANUP = "tools-cleanup";

export function toolJobs(): JobModule[] {
  return [
    {
      name: TOOLS_CLEANUP,
      queue: { retryLimit: 0, expireInSeconds: 600 },
      schedule: { cron: "20 * * * *", options: { tz: "UTC" } },
      skip: (ctx) => (ctx.accounts || ctx.media ? null : "no database for it"),
      async handle(ctx) {
        const db = (ctx.accounts?.db ?? ctx.media?.db)!;
        const report = await cleanUpTools(db, new Date());
        const websiteCounts = await cleanUpWebsiteCounts(db, new Date());
        const chats = await cleanUpChats(db, new Date());
        logger().info(
          { event: "tools.cleaned_up", ...report, websiteCounts, chats },
          "connected tools cleaned up",
        );
      },
    },
  ];
}
