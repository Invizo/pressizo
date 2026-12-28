"use client";

import { Button } from "@studio/ui";
import { accountsText as t } from "../../lib/accounts-text";
import type { AccountItem, NetworkView } from "./accounts-manager";
import { ConnectDialog } from "./connect-dialog";
import { NetworkRow } from "./network-row";
import { NetworkSetup } from "./network-setup";
import { SetupNeeded } from "./setup-needed";

/** One developer app sets up every network of its group, so networks that wait for the same one share a row. */
function groupsOf(networks: NetworkView[], used: (id: string) => boolean): NetworkView[][] {
  const groups: NetworkView[][] = [];
  for (const network of networks) {
    const waits = (n: NetworkView) => !n.ready && !!n.group && !used(n.id);
    const same = groups.find((g) => g[0]!.group === network.group && waits(g[0]!) && waits(network));
    if (same) same.push(network);
    else groups.push([network]);
  }
  return groups;
}

/** The developer apps that are set up. Rarely needed, so one quiet line at the foot of the panel. */
function DeveloperApps({ networks, csrfToken }: { networks: NetworkView[]; csrfToken: string }) {
  const apps = networks.filter(
    (n, i) => n.ready && n.canSetup && networks.findIndex((o) => o.group === n.group) === i,
  );
  if (apps.length === 0) return null;
  return (
    <div className="border-t border-border px-4 py-2.5 text-xs text-text-2" data-testid="developer-apps">
      <p>{t.changeDeveloperApp}</p>
      <div className="-ml-3 flex flex-wrap">
        {apps.map((network) => {
          const names = network.guide?.coverage.join(" and ") ?? network.name;
          return (
            <NetworkSetup
              key={network.id}
              network={network}
              csrfToken={csrfToken}
              label={{ text: names, name: t.changeSetupButton(names), plain: true }}
            />
          );
        })}
      </div>
    </div>
  );
}

/** Every network the Studio can post to, in one place that never moves: set it up, sign in, or add one more account. */
export function NetworksPanel({
  networks,
  accounts,
  pendingNetwork,
  csrfToken,
}: {
  networks: NetworkView[];
  accounts: AccountItem[];
  /** Accounts of this network were just found and wait for an answer above. */
  pendingNetwork: string | null;
  csrfToken: string;
}) {
  const offered = networks.filter((n) => n.offered);
  const count = (id: string) => accounts.filter((a) => a.network === id).length;
  const groups = groupsOf(offered, (id) => count(id) > 0 || pendingNetwork === id);
  const toConnect = offered.filter((n) => n.ready && count(n.id) === 0);
  // The one next step on a page without accounts. Beside a list of accounts nothing here is urgent.
  const filled = accounts.length === 0 && !pendingNetwork && toConnect.length === 1;
  return (
    <section aria-labelledby="networks-heading" className="@container rounded-lg bg-surface shadow-card">
      <h2 id="networks-heading" className="flex min-h-11 items-center px-4 text-md font-strong">
        {t.addTitle}
      </h2>
      <ul className="m-0 list-none p-0">
        {groups.map((group) => {
          const network = group[0]!;
          const connected = count(network.id);
          if (!network.ready) return <SetupNeeded key={network.id} networks={group} csrfToken={csrfToken} />;
          return (
            <NetworkRow
              key={network.id}
              networks={group}
              state={connected > 0 ? t.connectedCount(connected) : t.readyToConnect}
              action={
                pendingNetwork === network.id ? null : (
                  <ConnectDialog
                    network={network}
                    csrfToken={csrfToken}
                    trigger={
                      <Button
                        variant={filled ? "primary" : "default"}
                        aria-label={
                          connected > 0 ? t.connectAnotherOf(network.name) : t.connectButton(network.name)
                        }
                      >
                        {t.connect}
                      </Button>
                    }
                  />
                )
              }
            />
          );
        })}
      </ul>
      <DeveloperApps networks={offered} csrfToken={csrfToken} />
    </section>
  );
}
