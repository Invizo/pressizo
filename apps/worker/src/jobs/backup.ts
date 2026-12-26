import { checkActivityRetention } from "@studio/core/activity/retention";
import { logger } from "@studio/core/logging/logger";
import { backupTick } from "@studio/core/backup/execute";
import { validateDueStorages } from "@studio/core/backup/storages";
import type { JobModule } from "./types";

/** Every few seconds: starts the backup that is due by the schedule in Settings, and does the one that waits. */
export const BACKUP = "backup";
/** The nightly job of earlier versions. Its schedule lives in the queue's own tables until it is taken out. */
export const FORMER_BACKUP = "backup-daily";
/** Every night: confirms the activity log is still protected against changes (task 8, spec activity-log). */
export const ACTIVITY_RETENTION_CHECK = "activity-retention-check";

export function backupJobs(): JobModule[] {
  const backup: JobModule = {
    name: BACKUP,
    // Polled instead of a cron job of the queue: a backup may take ten hours, and the queue gives up on a job long
    // before that. A run that a stopped worker left behind is noticed by its missing sign of life.
    poll: true,
    skip: (ctx) => (ctx.backup ? null : "backups are not set up on this server"),
    async handle(ctx) {
      await validateDueStorages(ctx.backup!, new Date());
      await backupTick(ctx.backup!);
    },
  };
  const retention: JobModule = {
    name: ACTIVITY_RETENTION_CHECK,
    queue: { retryLimit: 0, expireInSeconds: 600 },
    schedule: { cron: "10 3 * * *", options: { tz: "UTC" } },
    async handle(ctx) {
      const db = ctx.accounts?.db ?? ctx.media?.db;
      if (!db) return;
      const report = await checkActivityRetention(db);
      if (report.ok) logger().info({ event: "activity.retention_ok" }, "activity log protection is in place");
      else
        logger().error(
          { event: "activity.retention_broken", missing: report.missing },
          "activity log protection is missing",
        );
    },
  };
  return [backup, retention];
}
