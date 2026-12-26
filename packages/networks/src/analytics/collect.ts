import { dayIn } from "@studio/core/schedule/slots";
import { metricSnapshots, followerSnapshots, socialAccounts, socialDeliveries } from "@studio/core/db/schema";
import { and, eq, gte, isNotNull, inArray } from "drizzle-orm";
import { AccountAccessError, getAccountCredentials, markReconnectNeeded } from "../accounts/keepalive";
import { nowOf } from "../accounts/context";
import type { AccountDeps } from "../accounts/types";
import { adapterFor } from "../adapters";
import { AuthRevokedError } from "../adapters/errors";
import type { AdapterTarget } from "../adapters/types";
import type { StoredMetrics } from "./metric-names";

const HOUR = 3_600_000;

/**
 * When each reading is taken, counted from the publish time. A reading is only taken while it is still close to
 * its time (`maxLate`): a "1 hour" number fetched three days late would be a 3 day number under the wrong label,
 * so after that the reading is left out rather than stored wrong.
 */
export const METRIC_WINDOWS = [
  { window: "1h", after: HOUR, maxLate: 11 * HOUR },
  { window: "24h", after: 24 * HOUR, maxLate: 48 * HOUR },
  { window: "7d", after: 7 * 24 * HOUR, maxLate: 7 * 24 * HOUR },
] as const;
export type MetricWindowId = (typeof METRIC_WINDOWS)[number]["window"];

export type { StoredMetrics };

export type CollectResult = { taken: number; unavailable: number; skippedAccounts: number };

type Log = (line: string) => void;

/**
 * Takes every metric reading that is due: for each published delivery, the 1 hour, 24 hour and 7 day readings
 * that have come due and are not stored yet. One network call per account covers all its posts. A failing account
 * is skipped and tried again on the next run; one that lost its access is marked for reconnecting. Safe to run
 * often: a reading is stored once per delivery and window.
 */
export async function collectMetrics(deps: AccountDeps, options: { log?: Log } = {}): Promise<CollectResult> {
  const log = options.log ?? (() => {});
  const now = nowOf(deps);
  const result: CollectResult = { taken: 0, unavailable: 0, skippedAccounts: 0 };
  const oldest = new Date(now.getTime() - Math.max(...METRIC_WINDOWS.map((w) => w.after + w.maxLate)));
  const rows = await deps.db
    .select({ d: socialDeliveries, a: socialAccounts })
    .from(socialDeliveries)
    .innerJoin(socialAccounts, eq(socialAccounts.id, socialDeliveries.accountId))
    .where(
      and(
        eq(socialDeliveries.status, "published"),
        isNotNull(socialDeliveries.remoteId),
        isNotNull(socialDeliveries.publishedAt),
        gte(socialDeliveries.publishedAt, oldest),
        eq(socialAccounts.status, "connected"),
      ),
    );
  if (rows.length === 0) return result;
  const have = await deps.db
    .select({ deliveryId: metricSnapshots.deliveryId, window: metricSnapshots.window })
    .from(metricSnapshots)
    .where(
      inArray(
        metricSnapshots.deliveryId,
        rows.map((r) => r.d.id),
      ),
    );
  const taken = new Set(have.map((h) => `${h.deliveryId}:${h.window}`));

  const byAccount = new Map<
    string,
    {
      account: (typeof rows)[number]["a"];
      due: { deliveryId: string; remoteId: string; windows: MetricWindowId[] }[];
    }
  >();
  for (const { d, a } of rows) {
    const published = d.publishedAt!.getTime();
    const windows = METRIC_WINDOWS.filter((w) => {
      const dueAt = published + w.after;
      return (
        now.getTime() >= dueAt && now.getTime() - dueAt <= w.maxLate && !taken.has(`${d.id}:${w.window}`)
      );
    }).map((w) => w.window);
    if (windows.length === 0) continue;
    const entry = byAccount.get(a.id) ?? { account: a, due: [] };
    entry.due.push({ deliveryId: d.id, remoteId: d.remoteId!, windows });
    byAccount.set(a.id, entry);
  }

  for (const { account, due } of byAccount.values()) {
    try {
      const { credentials } = await getAccountCredentials(deps, account.id);
      const adapter = adapterFor(account.network, {
        settings: deps.settings[account.network],
        fetch: deps.fetch,
        now: deps.now,
      });
      const target: AdapterTarget = { externalId: account.externalId, handle: account.handle };
      const snapshots = await adapter.metrics(credentials, target, [...new Set(due.map((x) => x.remoteId))]);
      const byRemote = new Map(snapshots.map((s) => [s.remoteId, s]));
      for (const item of due) {
        const snap = byRemote.get(item.remoteId);
        if (!snap) continue; // the network did not answer for this post: try again next run
        const stored: StoredMetrics = snap.unavailable
          ? { values: {}, unavailable: snap.unavailable }
          : { values: snap.metrics };
        for (const window of item.windows) {
          const inserted = await deps.db
            .insert(metricSnapshots)
            .values({ deliveryId: item.deliveryId, window, metrics: stored, takenAt: now })
            .onConflictDoNothing()
            .returning({ id: metricSnapshots.id });
          if (inserted.length > 0) {
            result.taken++;
            if (snap.unavailable) result.unavailable++;
          }
        }
      }
    } catch (error) {
      result.skippedAccounts++;
      if (error instanceof AuthRevokedError) {
        await markReconnectNeeded(deps, account.id, error.message);
        log(`metrics: ${account.network} account lost its access`);
      } else if (error instanceof AccountAccessError) {
        log(`metrics: ${account.network} account skipped (${error.code})`);
      } else {
        log(
          `metrics: ${account.network} account skipped (${error instanceof Error ? error.message : "error"})`,
        );
      }
    }
  }
  return result;
}

export type FollowerResult = { stored: number; notProvided: number; skippedAccounts: number };

/**
 * Stores today's follower count for every connected account that has none yet (one per account and day, the day
 * taken in the workspace time zone). A network that does not give a count stores nothing: no row is better than a
 * zero that reads as "nobody follows".
 */
export async function snapshotFollowers(
  deps: AccountDeps,
  options: { zone: string; log?: Log },
): Promise<FollowerResult> {
  const log = options.log ?? (() => {});
  const now = nowOf(deps);
  const day = dayIn(now, options.zone);
  const result: FollowerResult = { stored: 0, notProvided: 0, skippedAccounts: 0 };
  const accounts = await deps.db.select().from(socialAccounts).where(eq(socialAccounts.status, "connected"));
  const done = new Set(
    (
      await deps.db
        .select({ id: followerSnapshots.accountId })
        .from(followerSnapshots)
        .where(eq(followerSnapshots.day, day))
    ).map((r) => r.id),
  );
  for (const account of accounts) {
    if (done.has(account.id)) continue;
    try {
      const { credentials } = await getAccountCredentials(deps, account.id);
      const adapter = adapterFor(account.network, {
        settings: deps.settings[account.network],
        fetch: deps.fetch,
        now: deps.now,
      });
      const count = await adapter.followers(credentials, {
        externalId: account.externalId,
        handle: account.handle,
      });
      if (count === null || count === undefined) {
        result.notProvided++;
        continue;
      }
      await deps.db
        .insert(followerSnapshots)
        .values({ accountId: account.id, day, followers: count, takenAt: now })
        .onConflictDoNothing();
      result.stored++;
    } catch (error) {
      result.skippedAccounts++;
      if (error instanceof AuthRevokedError) await markReconnectNeeded(deps, account.id, error.message);
      log(
        `followers: ${account.network} account skipped (${error instanceof Error ? error.message : "error"})`,
      );
    }
  }
  return result;
}
