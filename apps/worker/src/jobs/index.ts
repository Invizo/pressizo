import { PgBoss } from "pg-boss";
import { accountJobs } from "./accounts";
import { analyticsJobs } from "./analytics";
import { autopilotJobs } from "./autopilot";
import { backupJobs, FORMER_BACKUP } from "./backup";
import { blogPublishJobs } from "./blog-publish";
import { docJobs } from "./docs";
import { socialPublishJobs } from "./social-publish";
import { toolJobs } from "./tools";
import type { JobContext, JobModule } from "./types";

/** Every job the worker runs. A group adds its module here. */
export const allJobs = (): JobModule[] => [
  ...blogPublishJobs(),
  ...accountJobs(),
  ...socialPublishJobs(),
  ...autopilotJobs(),
  ...analyticsJobs(),
  ...backupJobs(),
  ...toolJobs(),
  ...docJobs(),
];

/** Creates each queue, starts its worker and creates its schedule. Modules whose context is missing are skipped with a log line. */
export async function registerJobs(
  boss: PgBoss,
  ctx: JobContext,
  modules: JobModule[] = allJobs(),
  options: { pollingIntervalSeconds?: number } = {},
): Promise<string[]> {
  const registered: string[] = [];
  await boss.unschedule(FORMER_BACKUP);
  for (const mod of modules) {
    const reason = mod.skip?.(ctx) ?? null;
    if (reason) {
      ctx.log(`job ${mod.name} not registered: ${reason}`);
      continue;
    }
    await boss.createQueue(mod.name, mod.queue ?? {});
    await boss.work(
      mod.name,
      { pollingIntervalSeconds: options.pollingIntervalSeconds ?? 5 },
      async (jobs) => {
        await mod.handle(ctx, boss, jobs as never);
      },
    );
    if (mod.schedule)
      await boss.schedule(mod.name, mod.schedule.cron, mod.schedule.data ?? {}, mod.schedule.options);
    registered.push(mod.name);
  }
  return registered;
}

export function createBoss(connectionString: string): PgBoss {
  return new PgBoss({ connectionString, schema: "pgboss" });
}

/** Seconds between due-time polls. The cron sweep runs once a minute; polling keeps the wait to seconds. */
export const POLL_SECONDS = 10;

/**
 * Runs each `poll` module's handler now and then every `everySeconds`. Runs never overlap and an error is logged,
 * never thrown. Starting the worker therefore picks up whatever came
 * due while it was down at once. The returned function stops the timers and waits for what is still being done.
 */
export function startPolling(
  boss: PgBoss,
  ctx: JobContext,
  modules: JobModule[] = allJobs(),
  everySeconds: number = POLL_SECONDS,
): () => Promise<void> {
  const timers: NodeJS.Timeout[] = [];
  const busy = new Set<Promise<void>>();
  let stopped = false;
  for (const mod of modules) {
    if (!mod.poll || mod.skip?.(ctx)) continue;
    let running = false;
    const run = async () => {
      if (running || stopped) return;
      running = true;
      try {
        await mod.handle(ctx, boss, []);
      } catch (error) {
        ctx.log(`poll ${mod.name} failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        running = false;
      }
    };
    const track = () => {
      const work = run().finally(() => busy.delete(work));
      busy.add(work);
    };
    track();
    timers.push(setInterval(track, everySeconds * 1000));
  }
  return async () => {
    stopped = true;
    for (const t of timers) clearInterval(t);
    await Promise.all(busy);
  };
}
