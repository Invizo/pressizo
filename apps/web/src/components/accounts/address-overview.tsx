import type { NetworkReach, Reach } from "@studio/networks/accounts/config";
import type { NetworkId } from "@studio/networks/media-limits";
import { accountsText as t } from "../../lib/accounts-text";
import { NetworkMark } from "./network-mark";

export type ReachView = { id: NetworkId; name: string; reach: NetworkReach };

const PARTS = ["connect", "text", "files"] as const;

const Answer = ({ part, reach }: { part: (typeof PARTS)[number]; reach: Reach }) => (
  <div data-testid={`reach-${part}`}>
    <dt className="text-text-2">{t.reachPart[part]}</dt>
    <dd className={reach.ok ? "m-0 font-medium" : "m-0 font-medium text-crit"}>
      {reach.ok ? t.reachYes : t.reachNo}
    </dd>
  </div>
);

/** What each network lets this Studio do at the address it runs at. Only for members who set up connections. */
export function AddressOverview({ address, networks }: { address: string; networks: ReachView[] }) {
  return (
    <section
      aria-labelledby="address-heading"
      className="@container mt-6 grid gap-3 rounded-lg bg-surface p-4 shadow-card"
      data-testid="address-overview"
    >
      <div className="grid gap-1">
        <h2 id="address-heading" className="text-md font-strong">
          {t.reachTitle}
        </h2>
        <p className="max-w-[68ch] text-text-2 [overflow-wrap:anywhere]">{t.reachIntro(address)}</p>
      </div>
      <ul className="m-0 grid list-none p-0">
        {networks.map(({ id, name, reach }) => {
          const notes = PARTS.flatMap((part) => reach[part].note ?? []);
          return (
            <li
              key={id}
              className="grid gap-x-5 gap-y-1.5 border-t border-border py-3 last:pb-0 @2xl:grid-cols-[9rem_15rem_minmax(0,1fr)]"
              data-testid={`reach-${id}`}
            >
              <span className="flex min-h-6 items-center gap-2.5 self-start font-strong">
                <NetworkMark network={id} />
                {name}
              </span>
              <dl className="m-0 grid grid-cols-3 gap-x-2">
                {PARTS.map((part) => (
                  <Answer key={part} part={part} reach={reach[part]} />
                ))}
              </dl>
              {notes.length > 0 ? (
                <div className="grid max-w-[60ch] content-start gap-1 text-text-2 [overflow-wrap:anywhere]">
                  {notes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
