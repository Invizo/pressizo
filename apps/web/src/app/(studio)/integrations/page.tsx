import { csrfTokenFor } from "@studio/core/auth/csrf";
import { appHoldings } from "@studio/core/apps/remove";
import { appTermsOf } from "@studio/core/apps/terms";
import { db } from "@studio/core/db/client";
import { websiteAccessPaused, workingKeysByApp } from "@studio/core/website/keys";
import { apps as appsTable } from "@studio/core/db/schema";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { fixedSiteUrl, getSiteProfile } from "@studio/core/site/store";
import { APP_SETUP_MESSAGES, githubAppStatus } from "@studio/github/app-setup";
import { webhookBase } from "@studio/github/app-manifest";
import { getConnection, listBranchNames } from "@studio/github/connection";
import { getAppsStatus } from "@studio/github/discovery";
import { getImportStatus } from "@studio/github/import";
import { listInstallations } from "@studio/github/installations";
import { canCheckUsers } from "@studio/github/user-check";
import { chosenStorage } from "@studio/core/site/storage";
import { countPostsOnGithub } from "@studio/github/post-storage";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../components/page-header";
import {
  IntegrationsManager,
  type AccountView,
  type ConnectionView,
} from "../../../components/integrations/integrations-manager";
import { onlyApp } from "../../../lib/chosen-app";
import { guardPage } from "../../../lib/guard";
import { githubDeps, githubSetupDeps } from "../../../lib/github";
import { installOutcome, integrationsText } from "../../../lib/integrations-text";
import { timeZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Integrations" };
export const dynamic = "force-dynamic";

type Search = Promise<{ github?: string; app?: string }>;

const CREATE_PROBLEMS: Record<string, string> = {
  create_state: APP_SETUP_MESSAGES.state,
  create_expired: APP_SETUP_MESSAGES.expired,
  create_busy: APP_SETUP_MESSAGES.busy,
  create_failed: APP_SETUP_MESSAGES.unavailable,
  create_exists: APP_SETUP_MESSAGES.exists,
};

export default async function IntegrationsPage({ searchParams }: { searchParams: Search }) {
  const guard = await guardPage(["workspace.github", "workspace.apps"], "/integrations");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={integrationsText.title} />
        <DeniedState
          what="the Integrations page"
          permission={guard.missing}
          title={integrationsText.deniedTitle}
        />
      </>
    );
  }
  const permissions = effectivePermissions(guard.session);
  const canGithub = permissions.includes("workspace.github");
  const canApps = permissions.includes("workspace.apps");
  const canTerms = permissions.includes("blog.categories");
  const canSetup = permissions.includes("workspace.setup");
  const query = await searchParams;
  const deps = await githubDeps();
  const database = db();
  const zone = await timeZone();
  const stamp = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone });

  const setup = await githubAppStatus(githubSetupDeps());

  const row = await getConnection(database);
  let connection: ConnectionView | null = null;
  if (row) {
    let branches: string[] = [];
    if (deps && canGithub && row.status !== "disconnected") {
      const found = await listBranchNames(deps, row.installationId, `${row.owner}/${row.repo}`);
      if (found.ok) branches = found.branches;
    }
    connection = {
      repository: `${row.owner}/${row.repo}`,
      branch: row.branch,
      status: row.status,
      lastCheck: row.lastCheckedAt ? stamp.format(row.lastCheckedAt) : null,
      lastError: row.lastError,
      branches,
    };
  }

  const accounts: AccountView[] =
    deps && canGithub
      ? (await listInstallations(database)).map((i) => ({
          id: i.installationId,
          login: i.accountLogin,
          personal: i.accountType === null ? null : i.accountType === "User",
          approved: i.status === "approved",
          suspended: i.suspendedAt !== null,
          inUse: row?.installationId === i.installationId && row.status !== "disconnected",
        }))
      : [];

  const scope = guard.session.member.appScope;
  const rows = (await database.select().from(appsTable))
    .sort((a, b) => a.name.localeCompare(b.name))
    .filter((a) => !a.removedAt && (!scope || scope.includes(a.slug)));
  const only = await onlyApp(
    query.app,
    // The apps of the switcher.
    rows.filter((a) => a.inSite),
  );
  const shown = only ? [only] : rows;
  // A Studio that uses GitHub already never had to choose.
  const chosen = (await chosenStorage(database)) ?? (row || setup.source !== "none" ? "github" : null);
  const [appsStatus, importStatus, postsOnGithub] = await Promise.all([
    chosen === "github" ? getAppsStatus(database) : null,
    chosen === "github" ? getImportStatus(database) : null,
    chosen === "studio" ? 0 : countPostsOnGithub(database),
  ]);

  const now = new Date();
  // With posts on GitHub the repository says which apps there are, so only one that left it can go.
  const removable = shown.filter((a) => canApps && (chosen === "studio" || !a.inSite)).map((a) => a.slug);
  const [holdings, terms, keys, paused] = await Promise.all([
    appHoldings(database, removable, now),
    appTermsOf(
      database,
      shown.map((a) => a.slug),
    ),
    chosen === "studio" ? workingKeysByApp(database, now) : null,
    chosen === "studio" ? websiteAccessPaused(database) : false,
  ]);

  return (
    <>
      <PageHeader title={integrationsText.title} />
      <IntegrationsManager
        csrfToken={csrfTokenFor(guard.session.session.csrfSecret)}
        configured={deps !== null}
        canGithub={canGithub}
        canApps={canApps}
        canTerms={canTerms}
        connection={connection}
        accounts={accounts}
        timeZone={zone}
        canInstall={deps !== null && canCheckUsers(deps)}
        outcome={installOutcome(query.github)}
        canSetup={canSetup}
        setup={{
          source: setup.source,
          slug: setup.slug,
          updatedAt: setup.updatedAt ? stamp.format(setup.updatedAt) : null,
          webhookActive: setup.webhookActive,
        }}
        webhookWillBeActive={webhookBase(githubSetupDeps()) !== null}
        createProblem={CREATE_PROBLEMS[query.github ?? ""] ?? null}
        appsError={appsStatus?.error ?? null}
        appsCheckedAt={appsStatus ? stamp.format(new Date(appsStatus.checkedAt)) : null}
        apps={shown.map((a) => ({
          slug: a.slug,
          name: a.name,
          blog: a.blogEnabled,
          social: a.socialEnabled,
          authors: a.showAuthors,
          inSite: a.inSite,
          holds: removable.includes(a.slug) ? (holdings.get(a.slug) ?? []) : null,
          terms: terms.get(a.slug) ?? [],
          keys: keys?.get(a.slug) ?? 0,
        }))}
        only={only && { name: only.name, others: rows.length - 1 }}
        skipped={importStatus?.skipped ?? []}
        storage={{ chosen, repository: connection?.repository ?? null, postsOnGithub }}
        website={chosen === "studio" ? { paused, canManage: canSetup } : null}
        canAddApps={canApps && scope === null}
        site={
          canGithub && row && row.status !== "disconnected"
            ? { profile: await getSiteProfile(database), fixedUrl: fixedSiteUrl(), branch: row.branch }
            : null
        }
      />
    </>
  );
}
