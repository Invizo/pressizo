"use client";

import { cn } from "@studio/ui";
import type { SetupChoice, SetupStep } from "@studio/networks/setup-steps";
import { useRef } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import { AccountRow, reconnectId, rowGrid } from "./account-row";
import { FoundAccounts } from "./found-accounts";
import { columnsFor } from "./links";
import { NetworksPanel } from "./networks-panel";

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
  /** Where the Studio serves its picture; null when the network gave none. */
  picture: string | null;
  status: "connected" | "reconnect_needed";
  company: boolean;
  /** False for one of the whole company, for a member who works on some apps only: they post with it. */
  manageable: boolean;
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

/** The page in one sentence: how many accounts, and whether all of them can post. */
function Lead({ accounts, networks, canCompany }: Pick<Props, "accounts" | "networks" | "canCompany">) {
  if (accounts.length === 0) {
    const waiting = networks.filter((n) => !n.ready);
    if (waiting.length < networks.length) return canCompany ? t.leadReady : t.leadReadyScoped;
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
          {a.manageable ? (
            <a href={`#${reconnectId(a.id)}`} className="font-medium">
              {t.needsSignIn(a.name, a.networkName)}
            </a>
          ) : (
            t.needsSignIn(a.name, a.networkName)
          )}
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

/** An account that cannot post stands first. */
const lostFirst = (a: AccountItem, b: AccountItem) =>
  Number(b.status === "reconnect_needed") - Number(a.status === "reconnect_needed");

/** The accounts and what each posts for, with every network that can still be connected beside them. */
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
  const pausedCount = accounts.filter((a) => a.queuePaused).length;
  return (
    <div className="grid gap-4">
      <p
        ref={lead}
        tabIndex={-1}
        className="max-w-[68ch] text-md text-text-2 outline-none"
        data-testid="accounts-lead"
      >
        <Lead accounts={accounts} networks={networks} canCompany={canCompany} />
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
      {pending ? (
        <FoundAccounts
          key={pending.id}
          pending={pending}
          apps={apps}
          canCompany={canCompany}
          csrfToken={csrfToken}
          onDone={toLead}
        />
      ) : null}
      <div className="@container">
        <div
          className={cn(
            "grid items-start gap-4",
            accounts.length > 0 && "@4xl:grid-cols-[minmax(0,1fr)_18.5rem]",
          )}
        >
          {accounts.length > 0 ? (
            <div className="grid gap-3">
              <section aria-label={t.listLabel} className="@container rounded-lg bg-surface shadow-card">
                <div
                  aria-hidden="true"
                  className={cn(
                    "hidden min-h-11 items-center gap-x-3 border-b border-border px-4 text-xs font-medium text-text-2 @xl:grid",
                    rowGrid,
                  )}
                >
                  <span className="col-span-2">{t.accountColumn}</span>
                  <span>{t.postsForColumn}</span>
                </div>
                <ul className="m-0 list-none p-0">
                  {accounts.toSorted(lostFirst).map((account) => (
                    <AccountRow
                      key={account.id}
                      account={account}
                      network={networks.find((n) => n.id === account.network)!}
                      columns={columns}
                      canCompany={canCompany}
                      canWrite={canWrite}
                      showPaused={pausedCount < accounts.length}
                      csrfToken={csrfToken}
                      onGone={toLead}
                    />
                  ))}
                </ul>
              </section>
              <p className="px-4 text-xs text-text-2">{t.whoSees}</p>
            </div>
          ) : null}
          <NetworksPanel
            networks={networks}
            accounts={accounts}
            pendingNetwork={pending?.network ?? null}
            csrfToken={csrfToken}
          />
        </div>
      </div>
    </div>
  );
}
