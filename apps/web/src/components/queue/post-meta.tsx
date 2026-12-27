import type { NetworkId } from "@studio/networks/media-limits";
import { NetworkMark } from "../accounts/network-mark";

export type MetaAccount = { network: NetworkId; label: string };

/** Where a post goes, who wrote it and when, on one line that wraps between the facts and not inside them. */
export function PostMeta({
  accounts,
  noAccounts,
  facts,
}: {
  accounts: MetaAccount[];
  /** Said in place of the accounts when none is chosen. */
  noAccounts?: string;
  facts: string[];
}) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-2">
      {accounts.map((a, i) => (
        <li key={`${a.label}-${i}`} className="flex items-center gap-1.5 font-medium text-text">
          <NetworkMark network={a.network} size={14} />
          <span className="[overflow-wrap:anywhere]">{a.label}</span>
        </li>
      ))}
      {accounts.length === 0 && noAccounts ? <li>{noAccounts}</li> : null}
      {facts.map((f) => (
        <li key={f}>{f}</li>
      ))}
    </ul>
  );
}
