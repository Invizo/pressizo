import {
  dueAutopilotIdeas,
  endStaleTries,
  writeIdeaPost,
  type AutopilotDeps,
} from "@studio/networks/autopilot/write";
import type { JobContext, JobModule } from "./types";

/** Every minute: finds ideas Autopilot has to write now and queues one job for each. */
export const AUTOPILOT_SWEEP = "autopilot-sweep";
/** One idea. The singleton key is the idea id, so it is never queued or written twice at once. */
export const AUTOPILOT_WRITE = "autopilot-write";

const skip = (ctx: JobContext) =>
  ctx.accounts && ctx.media && ctx.ai ? null : "account settings, media storage or AI are not available";

const depsOf = (ctx: JobContext): AutopilotDeps => ({
  accounts: ctx.accounts!,
  media: ctx.media!,
  ai: ctx.ai!,
  timeZone: ctx.timeZone,
});

/** A failed try is never repeated by pg-boss: the idea holds the reason, and somebody decides to try again. */
export function autopilotJobs(): JobModule[] {
  const sweep: JobModule = {
    name: AUTOPILOT_SWEEP,
    queue: { retryLimit: 0, expireInSeconds: 120 },
    schedule: { cron: "* * * * *" },
    poll: true,
    skip,
    async handle(ctx, boss) {
      const deps = depsOf(ctx);
      const ended = await endStaleTries(deps);
      if (ended > 0) ctx.log(`${AUTOPILOT_SWEEP}: ended ${ended} unfinished text(s)`);
      for (const ideaId of await dueAutopilotIdeas(deps))
        await boss.send(AUTOPILOT_WRITE, { ideaId }, { singletonKey: ideaId });
    },
  };
  const write: JobModule<{ ideaId: string }> = {
    name: AUTOPILOT_WRITE,
    // Handled one after the other, so two ideas for one day do not take the same posting time.
    queue: { policy: "exclusive", retryLimit: 0, expireInSeconds: 900 },
    skip,
    async handle(ctx, _boss, jobs) {
      for (const job of jobs) {
        const out = await writeIdeaPost(depsOf(ctx), job.data.ideaId);
        if (out.done !== "skipped") ctx.log(`${AUTOPILOT_WRITE}: idea ${job.data.ideaId} ${out.done}`);
      }
    },
  };
  return [sweep, write as JobModule];
}
