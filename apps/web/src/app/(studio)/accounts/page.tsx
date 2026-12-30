import { authorize, effectivePermissions } from "@studio/core/rbac/authorize";
import { config } from "@studio/core/config";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { db } from "@studio/core/db/client";
import { apps as appsTable } from "@studio/core/db/schema";
import { listAccounts, pausedPostCounts } from "@studio/networks/accounts/accounts";
import { getPending } from "@studio/networks/accounts/connect";
import { networkReach, redirectUri } from "@studio/networks/accounts/config";
import { permissionLines } from "@studio/networks/accounts/providers";
import { NETWORK_IDS, NETWORK_NAMES, OFFERED_NETWORK_IDS } from "@studio/networks/media-limits";
import { getSetupStatus } from "@studio/networks/setup";
import { guideFor } from "@studio/networks/setup-guides";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../components/page-header";
import { AddressOverview } from "../../../components/accounts/address-overview";
import {
  AccountsManager,
  type AccountItem,
  type AppChoice,
  type Banner,
  type NetworkView,
  type PendingItem,
} from "../../../components/accounts/accounts-manager";
import { accountScope, browserSession } from "../../../lib/accounts";
import { accountDepsWithSetup, setupDeps } from "../../../lib/network-setup";
import { accountsText as t } from "../../../lib/accounts-text";
import { guardPage } from "../../../lib/guard";

export const metadata: Metadata = { title: "Accounts" };
export const dynamic = "force-dynamic";

type Search = Promise<{ pending?: string; connect?: string; detail?: string }>;

function bannerFor(query: { connect?: string; detail?: string }): Banner {
  if (query.connect === "cancelled") return { tone: "info", title: t.cancelled, body: t.cancelledBody };
  if (query.connect === "invalid") return { tone: "error", title: t.errorTitle, body: t.invalid };
  if (query.connect === "error")
    return { tone: "error", title: t.errorTitle, body: (query.detail ?? t.failed).slice(0, 300) };
  return null;
}

export default async function AccountsPage({ searchParams }: { searchParams: Search }) {
  const guard = await guardPage(["social.accounts"], "/accounts");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what="the Accounts page" permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  }
  const query = await searchParams;
  const deps = await accountDepsWithSetup();
  const scope = accountScope(guard.session);

  const list = await listAccounts(deps, scope);
  const paused = await pausedPostCounts(
    deps,
    list.filter((a) => a.status === "reconnect_needed").map((a) => a.id),
  );
  const accounts: AccountItem[] = list.map((a) => ({
    id: a.id,
    network: a.network,
    networkName: NETWORK_NAMES[a.network],
    kind: a.kind,
    name: a.name,
    handle: a.handle,
    picture: a.pictureUrl ? `/api/accounts/${a.id}/picture` : null,
    status: a.status,
    company: a.company,
    manageable: a.manageable,
    apps: a.apps,
    connectedByName: a.connectedByName || null,
    paused: paused.get(a.id) ?? 0,
    queuePaused: a.queuePaused,
  }));
  // An app that lost its social posting keeps its column while an account is still linked to it: no link is hidden.
  const linked = new Set(accounts.flatMap((a) => a.apps));
  const apps: AppChoice[] = (await db().select().from(appsTable))
    .filter((a) => (a.socialEnabled && a.inSite) || linked.has(a.slug))
    .filter((a) => !scope || scope.includes(a.slug))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({ slug: a.slug, name: a.name, off: !(a.socialEnabled && a.inSite) }));
  let pending: PendingItem | null = null;
  if (query.pending) {
    const found = await getPending(deps, query.pending, browserSession(guard.session), scope);
    if (found)
      pending = {
        id: found.id,
        network: found.network,
        networkName: NETWORK_NAMES[found.network],
        targets: found.targets.map((x) => ({
          externalId: x.externalId,
          kind: x.kind,
          name: x.name,
          handle: x.handle,
          picture: x.pictureUrl
            ? `/api/accounts/pending/${found.id}/picture?account=${encodeURIComponent(x.externalId)}`
            : null,
          alreadyConnected: x.alreadyConnected,
          links: x.links,
        })),
      };
  }

  const banner =
    bannerFor(query) ??
    (query.pending && !pending
      ? {
          tone: "error" as const,
          title: t.errorTitle,
          body: "That selection expired. Start the connection again below.",
        }
      : null);

  const filesUrl = config().S3_PUBLIC_ENDPOINT ?? config().S3_ENDPOINT;
  const canSetup = authorize(guard.session, "workspace.setup", { mutation: false }).ok;
  const offered = new Set<string>(OFFERED_NETWORK_IDS);
  // A network that is hidden for now stays in the list while one of its accounts is connected.
  const shown = NETWORK_IDS.filter(
    (id) => offered.has(id) || pending?.network === id || accounts.some((a) => a.network === id),
  );
  const networks: NetworkView[] = await Promise.all(
    shown.map(async (id) => {
      const guide = guideFor(id);
      const needsApp = guide.group !== null && offered.has(id);
      const status = needsApp && canSetup ? await getSetupStatus(setupDeps(), id) : null;
      return {
        id,
        name: NETWORK_NAMES[id],
        permissions: permissionLines(deps.settings[id]),
        group: guide.group,
        offered: offered.has(id),
        ready: deps.settings[id].missing.length === 0,
        needsApp,
        canSetup: needsApp && canSetup,
        setup: status && {
          source: status.source,
          clientId: status.clientId,
          access: status.access,
          secretSaved: status.secretSaved,
          updatedAt: status.updatedAt,
          unreadable: status.unreadable,
          lockedByServer: status.lockedByServer,
        },
        guide:
          needsApp && canSetup
            ? {
                intro: guide.intro,
                fact: guide.fact,
                steps: guide.steps,
                portalUrl: guide.portalUrl,
                portalLabel: guide.portalLabel,
                coverage: guide.sharedWith.map((n) => NETWORK_NAMES[n]),
                callbacks: guide.sharedWith.map((n) => ({
                  network: n,
                  name: NETWORK_NAMES[n],
                  address: redirectUri(deps.appUrl, n),
                })),
                fields: guide.fields,
                permissionsNote: guide.permissionsNote,
                reviewNote: guide.reviewNote,
                choice: guide.choice ?? null,
                addressNote: networkReach(id, deps.appUrl, filesUrl).connect.note,
              }
            : null,
      };
    }),
  );

  return (
    <>
      <PageHeader title={t.title} />
      <AccountsManager
        csrfToken={csrfTokenFor(guard.session.session.csrfSecret)}
        networks={networks}
        accounts={accounts}
        apps={apps}
        canCompany={scope === null}
        canWrite={effectivePermissions(guard.session).includes("social.draft")}
        pending={pending}
        banner={banner}
      />
      {canSetup ? (
        <AddressOverview
          address={deps.appUrl}
          networks={OFFERED_NETWORK_IDS.map((id) => ({
            id,
            name: NETWORK_NAMES[id],
            reach: networkReach(id, deps.appUrl, filesUrl),
          }))}
        />
      ) : null}
    </>
  );
}
