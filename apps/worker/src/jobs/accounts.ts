import { checkAllAccounts, refreshDueAccounts } from "@studio/networks/accounts/keepalive";
import type { JobModule } from "./types";

/** Every 10 minutes: refreshes tokens that are inside their network's refresh window (X and YouTube last 1 to 2 hours). */
export const ACCOUNTS_REFRESH = "accounts-refresh";
/** Daily: asks each network whether the saved access still works, which finds revoked access on tokens that never expire. */
export const ACCOUNTS_CHECK = "accounts-check";

const skip = (ctx: { accounts?: unknown }) => (ctx.accounts ? null : "account settings are not available");

export function accountJobs(): JobModule[] {
  const refresh: JobModule = {
    name: ACCOUNTS_REFRESH,
    queue: { retryLimit: 0, expireInSeconds: 300 },
    schedule: { cron: "*/10 * * * *" },
    skip,
    async handle(ctx) {
      const counts = await refreshDueAccounts(ctx.accounts!);
      if (counts.refreshed + counts.reconnect_needed + counts.retry_later > 0)
        ctx.log(
          `${ACCOUNTS_REFRESH}: refreshed ${counts.refreshed}, need reconnecting ${counts.reconnect_needed}, retry later ${counts.retry_later}`,
        );
    },
  };
  const check: JobModule = {
    name: ACCOUNTS_CHECK,
    queue: { retryLimit: 1, retryDelay: 300, expireInSeconds: 1800 },
    schedule: { cron: "17 3 * * *" },
    skip,
    async handle(ctx) {
      const result = await checkAllAccounts(ctx.accounts!);
      ctx.log(`${ACCOUNTS_CHECK}: ${result.ok} ok, ${result.reconnectNeeded} need reconnecting`);
    },
  };
  return [refresh, check];
}
