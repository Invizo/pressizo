import type { PgBoss, Job, Queue, ScheduleOptions } from "pg-boss";
import type { AiDeps } from "@studio/core/ai/connection";
import type { PostDeps } from "@studio/github/blog/save";
import type { RunnerDeps } from "@studio/core/backup/execute";
import type { MediaDeps } from "@studio/core/media/service";
import type { AccountDeps } from "@studio/networks/accounts/types";

/** What every job may use. Built once in main.ts; tests pass their own (a mock GitHub, a fake clock). */
export type JobContext = {
  /** Null when posts have no place yet (no GitHub App, and not kept in the Studio): blog jobs are then not registered. */
  blog: PostDeps | null;
  /** Social account tokens, networks and mail. Null when not available: account jobs are then not registered. */
  accounts?: AccountDeps | null;
  /** The media library (bucket) that posts read their files from. Null when storage is not set up: social publishing is then not registered. */
  media?: MediaDeps | null;
  /** The AI services and the members' keys. Without it Autopilot is not registered. */
  ai?: AiDeps | null;
  /** What a backup needs. Null when it is not set up: the backup job is then not registered. */
  backup?: RunnerDeps | null;
  /** The workspace time zone, for jobs that work in whole days. */
  timeZone: string;
  log: (line: string) => void;
};

/**
 * How a group adds worker jobs: export one `JobModule` per queue from `jobs/<name>.ts` and add it to
 * `jobs/index.ts`. The queue is created with `queue` (retries, expiry), an optional cron `schedule` creates
 * the recurring job, and `handle` receives the batch pg-boss hands over. Throwing makes pg-boss retry the job.
 */
export type JobModule<T extends object = object> = {
  name: string;
  queue?: Omit<Queue, "name">;
  schedule?: { cron: string; data?: object; options?: ScheduleOptions };
  /**
   * Also run `handle` (with no jobs) when the worker starts and every few seconds after, so a due item is picked
   * up within seconds rather than at the next cron minute. The cron schedule stays as the safety net.
   */
  poll?: boolean;
  /** Whether this module needs a context part that is missing (for example the GitHub App); true skips it with a log line. */
  skip?: (ctx: JobContext) => string | null;
  handle: (ctx: JobContext, boss: PgBoss, jobs: Job<T>[]) => Promise<void>;
};
