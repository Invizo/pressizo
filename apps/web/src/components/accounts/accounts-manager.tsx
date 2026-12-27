"use client";

import { Button, cn } from "@studio/ui";
import type { SetupChoice, SetupStep } from "@studio/networks/setup-steps";
import { useRef, type CSSProperties } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import { AccountCells, reconnectId } from "./account-row";
import { ConnectDialog } from "./connect-dialog";
import { FoundAccounts } from "./found-accounts";
import { Group, LedgerHead, MAX_TICK_COLUMNS, NetworkCell, Row, tickWidth, wideCell } from "./ledger";
import { columnsFor, type Column } from "./links";
import { NetworkSetup } from "./network-setup";
import { NeedRow, SetupNeeded } from "./setup-needed";

export type GuideView = {
  intro: string;
  /** The one thing to know before starting. */
  fact: string;
  steps: SetupStep[];
  portalUrl: string;
  portalLabel: string;
  /** Every network this one setup covers, by name (Meta covers two). */
  coverage: string[];
  callbacks: { network: string; name: string; address: string }[];
  fields: { key: "clientId" | "clientSecret"; label: string; secret: boolean; help: string }[];
  permissionsNote: string;
  reviewNote: string;
  /** What kind of app this is, where that changes the steps. */
  choice: SetupChoice | null;
  /** What to know about the callback address when the Studio runs at an address only this computer can open. */
  addressNote: string | null;
};
export type SetupView = {
  source: "environment" | "stored" | "none";
  clientId: string | null;
  access: string | null;
  secretSaved: boolean;
  updatedAt: string | null;
  unreadable: boolean;
  lockedByServer: boolean;
};
export type NetworkView = {
  id: string;
  name: string;
  permissions: string[];
  /** Networks with the same developer app have the same group (Facebook and Instagram). Null without one. */
  group: string | null;
  /** False for a network that is hidden for now and only here because an account of it is still connected. */
  offered: boolean;
  /** Its developer app values are present, from the server or from the Studio setup. */
  ready: boolean;
  /** False for Bluesky: no developer app. */
  needsApp: boolean;
  /** The member holds "Set up connections". */
  canSetup: boolean;
  /** Present only for a member who can set up; the status never carries a secret. */
  setup: SetupView | null;
  guide: GuideView | null;
};
export type AccountItem = {
  id: string;
  network: string;
  networkName: string;
  kind: string;
  name: string;
  handle: string | null;
  status: "connected" | "reconnect_needed";
  company: boolean;
  apps: string[];
  connectedByName: string | null;
  /** Queued posts that wait until the account is connected again. */
  paused: number;
  /** Someone paused the queue of this account by hand. */
  queuePaused?: boolean;
};
export type AppChoice = {
  slug: string;
  name: string;
  /** Its social posting is switched off, but an account is still linked to it. */
  off?: boolean;
};
export type PendingItem = {
  id: string;
  network: string;
  networkName: string;
  targets: {
    externalId: string;
    kind: string;
    name: string;
    handle: string | null;
    /** Where the Studio serves its picture; null when the network has none. */
    picture: string | null;
    alreadyConnected: boolean;
    links: { apps: string[]; company: boolean } | null;
  }[];
};
export type Banner = { tone: "info" | "error"; title: string; body: string } | null;

type Props = {
  csrfToken: string;
  networks: NetworkView[];
  accounts: AccountItem[];
  apps: AppChoice[];
  /** True for a member who works on every app and may link the whole company. */
  canCompany: boolean;
  /** The member may write social posts, so an account can lead to Compose. */
  canWrite: boolean;
  pending: PendingItem | null;
  banner: Banner;
};

/**
 * One developer app sets up every network of its group, so networks that wait for the same one share a row. A network
 * with accounts of its own keeps its own rows.
 */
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

/** The page in one sentence: how many accounts, and whether all of them can post. */
function Lead({ accounts, networks }: { accounts: AccountItem[]; networks: NetworkView[] }) {
  if (accounts.length === 0) {
    const waiting = networks.filter((n) => !n.ready);
    if (waiting.length < networks.length) return t.leadReady;
    return waiting.some((n) => n.canSetup) ? t.leadSetup : t.leadAsk;
  }
  const lost = accounts.filter((a) => a.status === "reconnect_needed");
  const paused = accounts.filter((a) => a.queuePaused).length;
  return (
    <>
      {t.leadCount(accounts.length, new Set(accounts.map((a) => a.network)).size)}{" "}
      {lost.length === 0 && paused === 0 ? t.leadAllPost(accounts.length) : null}
      {lost.map((a) => (
        <span key={a.id}>
          <a href={`#${reconnectId(a.id)}`} className="font-medium">
            {t.needsSignIn(a.name, a.networkName)}
          </a>
          .{" "}
        </span>
      ))}
      {paused > 0 ? (
        <>
          {t.leadPaused(paused, accounts.length)}{" "}
          <a href="/queue" className="font-medium">
            {t.openQueue}
          </a>
        </>
      ) : null}
    </>
  );
}

function NetworkRows({
  networks,
  accounts,
  columns,
  filled,
  finding,
  canCompany,
  canWrite,
  csrfToken,
  onGone,
}: {
  networks: NetworkView[];
  accounts: AccountItem[];
  columns: Column[];
  /** Connect is the one next step on the page, so its button is the filled one. */
  filled: boolean;
  /** Accounts just found on this network stand below its rows. */
  finding: boolean;
  canCompany: boolean;
  canWrite: boolean;
  csrfToken: string;
  onGone: () => void;
}) {
  const network = networks[0]!;
  const waits = !network.ready && network.offered;
  if (accounts.length === 0 && finding) return null;
  const rest = columns.length + 2;
  const need = waits ? (
    <SetupNeeded networks={networks} csrfToken={csrfToken} />
  ) : (
    <NeedRow
      text={t.readyBody(network.name)}
      action={
        <ConnectDialog
          network={network}
          csrfToken={csrfToken}
          trigger={<Button variant={filled ? "primary" : "default"}>{t.connectButton(network.name)}</Button>}
        />
      }
    />
  );
  return (
    <Group data-testid={`network-${network.id}`}>
      {accounts.length === 0 ? (
        <Row>
          <NetworkCell networks={networks} />
          <td colSpan={rest} className={wideCell}>
            {need}
          </td>
        </Row>
      ) : null}
      {accounts.map((account, i) => (
        <Row key={account.id} data-testid="account-row">
          {i === 0 ? (
            <NetworkCell networks={networks} rows={accounts.length + (waits ? 1 : 0)}>
              {network.ready && network.offered && !finding ? (
                <ConnectDialog
                  network={network}
                  csrfToken={csrfToken}
                  trigger={
                    <Button variant="plain" aria-label={t.connectAnotherOf(network.name)}>
                      {t.connectAnother}
                    </Button>
                  }
                />
              ) : null}
            </NetworkCell>
          ) : null}
          <AccountCells
            account={account}
            network={network}
            columns={columns}
            canCompany={canCompany}
            canWrite={canWrite}
            csrfToken={csrfToken}
            onGone={onGone}
          />
        </Row>
      ))}
      {accounts.length > 0 && waits ? (
        <Row>
          <td colSpan={rest} className={wideCell}>
            {need}
          </td>
        </Row>
      ) : null}
    </Group>
  );
}

/** The developer apps that are set up. Rarely needed, so one line under the list and not a button in every row. */
function DeveloperApps({ networks, csrfToken }: { networks: NetworkView[]; csrfToken: string }) {
  const apps = networks.filter(
    (n, i) => n.ready && n.canSetup && networks.findIndex((o) => o.group === n.group) === i,
  );
  if (apps.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-text-2" data-testid="developer-apps">
      <span>{t.changeDeveloperApp}</span>
      <span className="-ml-3 flex flex-wrap sm:ml-0">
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
      </span>
    </div>
  );
}

/** Accounts as one list: each network, its accounts, and a tick for every app they post for. */
export function AccountsManager({
  csrfToken,
  networks,
  accounts,
  apps,
  canCompany,
  canWrite,
  pending,
  banner,
}: Props) {
  const lead = useRef<HTMLParagraphElement>(null);
  const toLead = () => lead.current?.focus();
  const columns = columnsFor(apps, canCompany);
  const of = (id: string) => accounts.filter((a) => a.network === id);
  const groups = groupsOf(networks, (id) => of(id).length > 0 || pending?.network === id);
  const toConnect = networks.filter((n) => n.ready && n.offered && of(n.id).length === 0);
  // Ticks belong to connected accounts, so their column names wait for the first one.
  const bare = accounts.length === 0;
  return (
    <div className="grid gap-4">
      <p
        ref={lead}
        tabIndex={-1}
        className="max-w-[68ch] text-md text-text-2 outline-none"
        data-testid="accounts-lead"
      >
        <Lead accounts={accounts} networks={networks} />
      </p>
      {banner ? (
        <div
          role={banner.tone === "error" ? "alert" : "status"}
          className={`rounded-md px-3 py-2 ${banner.tone === "error" ? "bg-crit-bg text-crit" : "bg-info-bg text-info"}`}
          data-testid="connect-banner"
        >
          <p className="font-medium">{banner.title}</p>
          <p className="text-xs">{banner.body}</p>
        </div>
      ) : null}
      <div className={columns.length > MAX_TICK_COLUMNS ? undefined : "@container"}>
        <div className="overflow-x-auto rounded-lg bg-surface p-px shadow-card">
          <table
            aria-label={t.tableLabel}
            className={cn(
              "block w-full border-collapse @4xl:table [&>thead+tbody]:border-t-0",
              !bare && "@4xl:[&>thead+tbody]:border-t",
            )}
            style={{ "--tick-width": `${tickWidth(columns)}px` } as CSSProperties}
          >
            <LedgerHead columns={columns} bare={bare} />
            {groups.flatMap((group) => {
              const { id } = group[0]!;
              const finding = pending?.network === id;
              return [
                <NetworkRows
                  key={id}
                  networks={group}
                  accounts={of(id)}
                  columns={columns}
                  filled={!pending && toConnect.length === 1}
                  finding={finding}
                  canCompany={canCompany}
                  canWrite={canWrite}
                  csrfToken={csrfToken}
                  onGone={toLead}
                />,
                pending && finding ? (
                  <FoundAccounts
                    key={pending.id}
                    pending={pending}
                    apps={apps}
                    rest={columns.length + 2}
                    canCompany={canCompany}
                    csrfToken={csrfToken}
                    onDone={toLead}
                  />
                ) : null,
              ];
            })}
          </table>
        </div>
      </div>
      <DeveloperApps networks={networks} csrfToken={csrfToken} />
      {accounts.length > 0 ? <p className="text-text-2">{t.whoSees}</p> : null}
    </div>
  );
}
