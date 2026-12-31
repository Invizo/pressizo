"use client";

import {
  Badge,
  Button,
  ChevronRightIcon,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  cn,
  useToast,
  selectClass,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type ComponentProps, type ReactNode } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { Accounts, type AccountView } from "./accounts";
import { Alert } from "./alert";
import { AppCard, NoApps, type AppView } from "./app-cards";
import { ChooseRepository, type RepositoryPick } from "./choose-repository";
import { ConnectionMap } from "./connection-map";
import { ConnectGitHub } from "./connect-github";
import { send } from "./send";
import { AddApp } from "./add-app";
import { PostStorageChoice, type PostStorageView } from "./post-storage";
import { storageText } from "../../lib/storage-text";
import type { WebsiteView } from "./website-row";
import { OnlyApp } from "../tools/only-app";
import { useAppChoice } from "../shell/app-choice";
import { SiteSetup, type SiteSetupView } from "./site-setup";

export type { AccountView, AppView };
export type ConnectionView = {
  repository: string;
  branch: string;
  status: "connected" | "disconnected" | "error";
  lastCheck: string | null;
  lastError: string | null;
  branches: string[];
};

type Props = {
  csrfToken: string;
  configured: boolean;
  canGithub: boolean;
  canApps: boolean;
  canTerms: boolean;
  connection: ConnectionView | null;
  accounts: AccountView[];
  /** The workspace's zone, for the dates in the repository list. */
  timeZone: string;
  /** False when the App's client id or secret is missing, so no new installation can be checked. */
  canInstall: boolean;
  /** What the last return from GitHub led to, or null. */
  outcome: { tone: "ok" | "crit"; text: string } | null;
  appsError: string | null;
  appsCheckedAt: string | null;
  /** With an app chosen in the sidebar, that one alone. */
  apps: AppView[];
  /** The app that is chosen, and how many others are not shown. Null for every app. */
  only: { name: string; others: number } | null;
  skipped: { path: string; reason: string }[];
  canSetup: boolean;
  setup: AppSetupView;
  /** True when GitHub can reach this Studio, so the App's webhook will be on. */
  webhookWillBeActive: boolean;
  /** Plain words about a failed return from GitHub, or null. */
  createProblem: string | null;
  /** How the site keeps its blog. Null without a repository, or for a member who may not change it. */
  site: SiteSetupView | null;
  storage: PostStorageView;
  /** Whether websites get posts and who connects them. Null while posts are not kept in the Studio. */
  website: WebsiteView | null;
  /** The member may add apps by hand, which is possible while posts are kept in the Studio. */
  canAddApps: boolean;
};

export type AppSetupView = {
  source: "environment" | "stored" | "unreadable" | "none";
  slug: string | null;
  updatedAt: string | null;
  webhookActive: boolean | null;
};

const panel = "grid gap-3 rounded-lg bg-surface p-4 shadow-card desktop:p-5";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-0.5">
      <dt className="text-xs text-text-2">{label}</dt>
      <dd className="m-0 font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Step({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className="grid content-start gap-4">
      <div className="grid gap-1">
        <h3 className="font-display text-md font-strong">{title}</h3>
        <p className="max-w-[62ch] text-text-2">{body}</p>
      </div>
      {children}
    </div>
  );
}

function AppStatus({
  setup,
  canSetup,
  csrfToken,
}: {
  setup: AppSetupView;
  canSetup: boolean;
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const result = await send("/api/github/app", csrfToken, undefined, "DELETE");
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? t.failed);
      return;
    }
    toast.show({ title: t.removed, tone: "success" });
    router.refresh();
  }

  return (
    <div className="grid content-start gap-3">
      <dl className="m-0">
        <Fact label={t.appFact}>
          {setup.source === "environment" ? t.appSetByServer : t.appStored(setup.slug ?? "", setup.updatedAt)}
        </Fact>
      </dl>
      {setup.source === "stored" && setup.webhookActive === false ? (
        <p className="max-w-[62ch] text-xs text-text-2">{t.webhookOffNote}</p>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      {setup.source === "stored" && canSetup ? (
        <div>
          <Dialog>
            <DialogTrigger asChild>
              <Button>{t.removeStored}</Button>
            </DialogTrigger>
            <DialogContent
              title={t.removeTitle}
              description={t.removeBody}
              footer={
                <>
                  <DialogClose asChild>
                    <Button>{t.cancel}</Button>
                  </DialogClose>
                  <Button variant="critical" onClick={remove} disabled={busy}>
                    {t.removeStored}
                  </Button>
                </>
              }
            >
              {null}
            </DialogContent>
          </Dialog>
        </div>
      ) : null}
    </div>
  );
}

function ConnectedView({
  connection,
  canGithub,
  csrfToken,
  onReading,
}: {
  connection: ConnectionView;
  canGithub: boolean;
  csrfToken: string;
  onReading: (reading: boolean) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [branch, setBranch] = useState(connection.branch);
  const [busy, setBusy] = useState<null | "branch" | "refresh" | "disconnect">(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "branch" | "refresh" | "disconnect") {
    setBusy(kind);
    setError(null);
    onReading(kind !== "disconnect");
    const path = {
      branch: "/api/github/branch",
      refresh: "/api/github/refresh",
      disconnect: "/api/github/disconnect",
    }[kind];
    const result = await send(path, csrfToken, kind === "branch" ? { branch } : undefined);
    setBusy(null);
    onReading(false);
    if (!result.ok) {
      setError(result.message ?? t.failed);
      router.refresh();
      return;
    }
    if (kind === "branch") toast.show({ title: t.branchChanged(branch), tone: "success" });
    if (kind === "disconnect") toast.show({ title: t.disconnected, tone: "success" });
    if (kind === "refresh") {
      const posts = (result.data?.posts ?? {}) as { imported?: number; updated?: number };
      toast.show({
        title: t.refreshed(
          typeof result.data?.apps === "number" ? result.data.apps : null,
          (posts.imported ?? 0) + (posts.updated ?? 0),
        ),
        tone: "success",
      });
    }
    router.refresh();
  }

  return (
    <div className="grid content-start gap-4">
      <dl className="m-0 grid gap-3 desktop:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
        <Fact label={t.repositoryFact}>{connection.repository}</Fact>
        <Fact label={t.branchFact}>{connection.branch}</Fact>
        <Fact label={t.lastCheckFact}>{connection.lastCheck ?? t.neverChecked}</Fact>
      </dl>
      {connection.status === "disconnected" ? (
        <Alert>{connection.lastError ?? t.disconnectedBody}</Alert>
      ) : null}
      {connection.status === "error" && connection.lastError ? <Alert>{connection.lastError}</Alert> : null}
      {error ? <Alert>{error}</Alert> : null}
      {!canGithub ? null : connection.status === "disconnected" ? (
        <div>
          <Button className="min-h-9 px-4" onClick={() => run("refresh")} disabled={busy !== null}>
            {busy === "refresh" ? t.checking : t.checkAgain}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              className="min-h-9 px-4"
              onClick={() => run("refresh")}
              disabled={busy !== null}
            >
              {busy === "refresh" ? t.refreshing : t.refresh}
            </Button>
            <Dialog>
              <DialogTrigger asChild>
                <Button className="min-h-9 px-4">{t.disconnect}</Button>
              </DialogTrigger>
              <DialogContent
                title={t.disconnectTitle}
                description={t.disconnectBody}
                footer={
                  <>
                    <DialogClose asChild>
                      <Button>{t.cancel}</Button>
                    </DialogClose>
                    <Button variant="critical" onClick={() => run("disconnect")} disabled={busy !== null}>
                      {t.disconnect}
                    </Button>
                  </>
                }
              >
                {null}
              </DialogContent>
            </Dialog>
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
            <div className="min-w-48 max-w-sm flex-1 basis-48">
              <Field id="gh-branch-change" label={t.branchChangeLabel}>
                <select className={selectClass} value={branch} onChange={(e) => setBranch(e.target.value)}>
                  {[...new Set([connection.branch, ...connection.branches])].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Button
              className="min-h-8"
              onClick={() => run("branch")}
              disabled={busy !== null || branch === connection.branch}
            >
              {t.changeBranch}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function statusBadge(connection: ConnectionView | null) {
  if (!connection) return { tone: "neutral" as const, label: t.statusNone };
  return {
    connected: { tone: "ok" as const, label: t.statusConnected },
    disconnected: { tone: "crit" as const, label: t.statusDisconnected },
    error: { tone: "warn" as const, label: t.statusError },
  }[connection.status];
}

function mapFor(props: Props, pick: RepositoryPick | null): ComponentProps<typeof ConnectionMap> {
  const { configured, connection, accounts } = props;
  if (configured && connection) {
    const lost = connection.status === "disconnected";
    return {
      github: { state: "done", detail: connection.repository.split("/")[0]! },
      githubLink: "joined",
      repository: lost
        ? { state: "next", detail: t.mapRepositoryLost(connection.repository) }
        : { state: "done", detail: `${connection.repository}, ${connection.branch}` },
      repositoryLink: lost ? "broken" : "joined",
    };
  }
  const [first] = accounts;
  // The App by itself connects nothing, so until an account has it the button is still the next step.
  if (!configured || !first)
    return {
      github: {
        state: "next",
        detail: (configured ? props.canGithub : props.canSetup) ? t.mapGithubNext : t.mapOwnerConnects,
      },
      githubLink: "open",
      repository: { state: "later", detail: t.mapRepositoryLater },
      repositoryLink: "open",
    };
  const waiting = accounts.every((a) => !a.approved);
  return {
    github: {
      state: "done",
      detail: props.canGithub ? t.mapGithubReady(first.login, accounts.length - 1) : t.mapGithubSetUp,
    },
    githubLink: "joined",
    repository: {
      state: "next",
      detail: pick
        ? `${pick.repository}, ${pick.branch}`
        : waiting
          ? t.mapRepositoryWaiting
          : t.mapRepositoryNext,
    },
    repositoryLink: "open",
  };
}

function GitHubSection(props: Props) {
  const { connection, accounts, outcome, canGithub, canSetup, configured, setup, csrfToken } = props;
  const choosing = !connection || connection.status === "disconnected";
  const [pick, setPick] = useState<RepositoryPick | null>(null);
  const [reading, setReading] = useState(false);
  const badge = statusBadge(configured ? connection : null);
  const usable = accounts.filter((a) => a.approved && !a.suspended);

  return (
    <section aria-labelledby="gh-heading" className="rounded-lg bg-surface shadow-card">
      <div className="flex items-center gap-2 px-4 py-3 desktop:px-5">
        <h2 id="gh-heading" className="flex-1 text-md font-strong">
          {t.githubHeading}
        </h2>
        <Badge tone={badge.tone} data-testid="github-status">
          {badge.label}
        </Badge>
      </div>
      <div className="px-2">
        <ConnectionMap {...mapFor(props, pick)} reading={reading} />
      </div>
      <div
        className={cn(
          "grid gap-5 p-4 desktop:p-5",
          configured && "lg:grid-cols-[minmax(0,1fr)_264px] lg:gap-8",
        )}
      >
        <div className="grid content-start gap-4">
          {props.createProblem ? <Alert>{props.createProblem}</Alert> : null}
          {!configured ? (
            <>
              {setup.source === "unreadable" ? (
                <div className="grid gap-1 rounded-md bg-warn-bg px-3 py-2 text-warn">
                  <h3 className="font-strong">{t.unreadableTitle}</h3>
                  <p className="max-w-[62ch]">{t.unreadableBody}</p>
                </div>
              ) : null}
              {canSetup ? (
                <div className="grid gap-3">
                  <Step title={t.noneTitle} body={t.noneBody} />
                  <ConnectGitHub csrfToken={csrfToken} webhookWillBeActive={props.webhookWillBeActive} />
                </div>
              ) : (
                <Step title={t.notConfiguredTitle} body={t.createOwnerOnly} />
              )}
            </>
          ) : (
            <>
              {outcome?.tone === "crit" ? <Alert>{outcome.text}</Alert> : null}
              {outcome?.tone === "ok" ? (
                <p role="status" className="rounded-md bg-ok-bg px-3 py-2 text-xs font-medium text-ok">
                  {outcome.text}
                </p>
              ) : null}
              {connection ? (
                <ConnectedView
                  connection={connection}
                  canGithub={canGithub}
                  csrfToken={csrfToken}
                  onReading={setReading}
                />
              ) : (
                <Step
                  title={t.noneTitle}
                  body={
                    !canGithub
                      ? t.noneNoPermission
                      : accounts.length === 0
                        ? t.noneBody
                        : accounts.some((a) => a.approved)
                          ? t.noneApproved
                          : t.noneWithAccounts
                  }
                />
              )}
              {canGithub ? (
                <Accounts
                  accounts={accounts}
                  canInstall={props.canInstall}
                  mayBePrivate={setup.source === "stored" && accounts.length === 0 && canSetup}
                  canSetup={canSetup}
                  csrfToken={csrfToken}
                />
              ) : null}
              {canGithub && choosing && usable.length > 0 ? (
                <ChooseRepository
                  accounts={usable}
                  canInstall={props.canInstall}
                  timeZone={props.timeZone}
                  csrfToken={csrfToken}
                  onPick={setPick}
                />
              ) : null}
            </>
          )}
        </div>
        {configured ? (
          <div className="border-t border-border pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
            <AppStatus setup={setup} canSetup={canSetup} csrfToken={csrfToken} />
          </div>
        ) : null}
      </div>
      {configured ? null : (
        <details className="group border-t border-border text-xs text-text-2">
          <summary className="flex min-h-tap list-none items-center gap-1 rounded-b-lg px-4 text-text hover:bg-hover active:bg-pressed group-open:rounded-none desktop:px-5 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              size={16}
              className="transition-transform duration-(--motion-fast) group-open:rotate-90"
            />
            {t.adminSummary}
          </summary>
          <p className="max-w-[80ch] px-4 pb-4 pt-1 [overflow-wrap:anywhere] desktop:px-5">
            {t.notConfiguredBody}
          </p>
        </details>
      )}
    </section>
  );
}

export function IntegrationsManager(props: Props) {
  const { canGithub, canApps, canTerms, csrfToken, only } = props;
  const { choose } = useAppChoice();
  const inStudio = props.storage.chosen === "studio";
  return (
    <div className="grid gap-4">
      <p className="max-w-[70ch] text-text-2">{t.intro}</p>

      {/* The key takes the saved choice over when it changed, here or in another window. */}
      <PostStorageChoice
        key={props.storage.chosen ?? "none"}
        storage={props.storage}
        canChange={canGithub}
        csrfToken={csrfToken}
      />

      {props.storage.chosen === "github" ? <GitHubSection {...props} /> : null}

      {props.site ? <SiteSetup site={props.site} csrfToken={csrfToken} /> : null}

      <section aria-labelledby="apps-heading" className={panel}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="apps-heading" className="flex-1 scroll-mt-20 text-md font-strong">
            {t.appsHeading}
          </h2>
          {props.appsCheckedAt && props.apps.length > 0 ? (
            <p className="text-xs text-text-2">{t.appsCheckedAt(props.appsCheckedAt)}</p>
          ) : null}
        </div>
        <p className="max-w-[80ch] text-text-2">{t.appsIntro}</p>
        {only && only.others > 0 ? (
          <OnlyApp text={t.onlyApp(only.name)} hidden={t.hiddenApps(only.others)} href="/integrations" />
        ) : null}
        {props.appsError ? <Alert>{t.appsError(props.appsError)}</Alert> : null}
        {props.apps.length === 0 ? (
          inStudio && props.canAddApps ? (
            <p className="text-text-2">{storageText.noApps}</p>
          ) : (
            <NoApps
              body={
                props.storage.chosen === null
                  ? t.appsEmptyUndecided
                  : canGithub
                    ? t.appsEmptyBody
                    : t.appsEmptyNoPermission
              }
            />
          )
        ) : (
          <>
            <p className="text-text-2">
              {!canApps
                ? t.appsReadOnly
                : only
                  ? t.appHelp(only.name)
                  : inStudio
                    ? storageText.appsHelp
                    : t.appsHelp}
            </p>
            <ul
              className={cn("m-0 grid list-none items-start gap-3 p-0", !only && "desktop:grid-cols-2")}
              data-testid="app-list"
            >
              {props.apps.map((a) => (
                <AppCard
                  key={a.slug}
                  app={a}
                  canApps={canApps}
                  canTerms={canTerms}
                  website={props.website}
                  csrfToken={csrfToken}
                />
              ))}
            </ul>
          </>
        )}
        {inStudio && props.canAddApps ? (
          <AddApp csrfToken={csrfToken} onAdded={(slug) => choose(slug)} />
        ) : null}
      </section>

      {props.skipped.length > 0 ? (
        <section aria-labelledby="skip-heading" className={panel}>
          <h2 id="skip-heading" className="text-md font-strong">
            {t.skippedHeading}
          </h2>
          <p className="text-text-2">{t.skippedBody}</p>
          <ul className="m-0 grid list-none divide-y divide-border p-0">
            {props.skipped.map((s) => (
              <li key={s.path} className="grid gap-0.5 py-2 [overflow-wrap:anywhere]">
                <span className="font-mono text-xs">{s.path}</span>
                <span className="text-text-2">{s.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
