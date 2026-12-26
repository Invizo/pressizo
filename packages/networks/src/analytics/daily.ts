import { addDays } from "@studio/core/calendar/days";
import { dayIn } from "@studio/core/schedule/slots";
import type { NetworkId } from "../media-limits";

/** One line of a chart: a value for each day, or null where there is no reading. A null is never drawn as zero. */
export type DaySeries<K extends string = string> = { key: K; name: string; values: (number | null)[] };

/** Every day from `from` to `to` as the zone counts them, both included: 30 times 24 hours touch 31 days. */
export function daysOf(from: Date, to: Date, zone: string): string[] {
  const last = dayIn(to, zone);
  const days: string[] = [];
  for (let day = dayIn(from, zone); day <= last; day = addDays(day, 1)) days.push(day);
  return days;
}

type Reading = { network: NetworkId; points: { day: string; followers: number }[] };

/**
 * Followers gained or lost per network since the first reading in `days`, added up over its accounts. A day without
 * a reading keeps the last count; before the first and after the last reading there is nothing to say, so null.
 */
export function followerGrowth(
  accounts: readonly Reading[],
  days: readonly string[],
  names: Record<NetworkId, string>,
): DaySeries<NetworkId>[] {
  const byNetwork = new Map<NetworkId, Reading["points"][]>();
  for (const { network, points } of accounts) {
    const shown = points.filter((p) => p.day >= days[0]! && p.day <= days.at(-1)!);
    if (shown.length > 0) byNetwork.set(network, [...(byNetwork.get(network) ?? []), shown]);
  }
  return [...byNetwork].map(([key, series]) => {
    const first = series.map((s) => s[0]!.day).sort()[0]!;
    const last = series
      .map((s) => s.at(-1)!.day)
      .sort()
      .at(-1)!;
    return {
      key,
      name: names[key],
      values: days.map((day) =>
        day < first || day > last
          ? null
          : series.reduce((sum, s) => {
              const known = s.filter((p) => p.day <= day).at(-1);
              return known ? sum + known.followers - s[0]!.followers : sum;
            }, 0),
      ),
    };
  });
}
