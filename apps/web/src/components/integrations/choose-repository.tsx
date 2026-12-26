"use client";

import { Button, Field, useToast, selectClass } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState, type FormEvent } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import type { AccountView } from "./accounts";
import { Alert } from "./alert";
import { AccountSwitcher, RepositoryList, type Loaded, type RepositoryView } from "./repository-list";
import { send } from "./send";

export type RepositoryPick = { repository: string; branch: string };

/** Answers that mean the account itself changed on GitHub, so the page's list of accounts is out of date. */
const ACCOUNT_CHANGED = new Set([
  "installation_unknown",
  "installation_suspended",
  "installation_not_approved",
]);

type Answer = { loaded: NonNullable<Loaded>; accountChanged: boolean };

async function readRepositories(installationId: string, signal: AbortSignal): Promise<Answer> {
  try {
    const query = new URLSearchParams({ installation: installationId });
    const res = await fetch(`/api/github/repositories?${query}`, { credentials: "same-origin", signal });
    const body = (await res.json()) as { repositories?: RepositoryView[]; error?: string; message?: string };
    if (res.ok && body.repositories)
      return { loaded: { repositories: body.repositories }, accountChanged: false };
    return {
      loaded: { problem: body.message ?? t.failed },
      accountChanged: ACCOUNT_CHANGED.has(body.error ?? ""),
    };
  } catch {
    return { loaded: { problem: t.failed }, accountChanged: false };
  }
}

/** The picker: an account, a search over its repositories, then the branch. */
export function ChooseRepository({
  accounts,
  canInstall,
  timeZone,
  csrfToken,
  onPick,
}: {
  /** The accounts the Studio may use. At least one. */
  accounts: AccountView[];
  canInstall: boolean;
  timeZone: string;
  csrfToken: string;
  /** Told while the person chooses, so the connection map can show it before anything is sent. */
  onPick: (pick: RepositoryPick | null) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [accountId, setAccountId] = useState<string | null>(null);
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0]!;
  const [byAccount, setByAccount] = useState<Record<string, Loaded>>({});
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState<{
    account: string;
    repository: RepositoryView;
    branch: string;
  } | null>(null);
  // A choice belongs to its account: it is dropped when that account is no longer the one shown.
  const chosen = choice?.account === account.id ? choice : null;
  const [found, setFound] = useState<{ repository: string; branches: string[] | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function choose(repository: RepositoryView, branch = repository.defaultBranch) {
    setChoice({ account: account.id, repository, branch });
    setError(null);
    onPick({ repository: repository.fullName, branch });
  }

  const received = useEffectEvent((id: string, { loaded, accountChanged }: Answer) => {
    setByAccount((all) => ({ ...all, [id]: loaded }));
    if (accountChanged) router.refresh();
    // The only repository the App can reach is chosen. With several, posts would go to whichever came first.
    if (accounts.length === 1 && "repositories" in loaded && loaded.repositories.length === 1)
      choose(loaded.repositories[0]!);
  });
  useEffect(() => {
    const stop = new AbortController();
    void readRepositories(account.id, stop.signal).then((answer) => {
      if (!stop.signal.aborted) received(account.id, answer);
    });
    return () => stop.abort();
  }, [account.id, attempt]);

  // Only the chosen repository's branches are read: an account can hold hundreds of repositories.
  const fullName = chosen?.repository.fullName;
  useEffect(() => {
    if (!fullName) return;
    const stop = new AbortController();
    const query = new URLSearchParams({ installation: account.id, repository: fullName });
    const store = (branches: string[] | null) => {
      if (!stop.signal.aborted) setFound({ repository: fullName, branches });
    };
    fetch(`/api/github/branches?${query}`, { credentials: "same-origin", signal: stop.signal })
      .then(async (res) => store(res.ok ? ((await res.json()) as { branches: string[] }).branches : null))
      .catch(() => store(null));
    return () => stop.abort();
  }, [account.id, fullName]);
  const branchesRead = found?.repository === fullName ? found : null;
  const branches = chosen
    ? [...new Set([chosen.repository.defaultBranch, ...(branchesRead?.branches ?? [])])]
    : [];

  function switchAccount(id: string) {
    setAccountId(id);
    setSearch("");
    setChoice(null);
    setError(null);
    onPick(null);
  }

  function retry() {
    setByAccount((all) => ({ ...all, [account.id]: undefined }));
    setAttempt((n) => n + 1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !chosen) return;
    setBusy(true);
    setError(null);
    const repository = chosen.repository.fullName;
    const body = { installationId: account.id, repository, branch: chosen.branch };
    const result = await send("/api/github/connect", csrfToken, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? t.failed);
      return;
    }
    // Null: the site is not set up yet, or GitHub could not be read. The page says which.
    const read = typeof result.data?.posts === "number";
    toast.show({
      title: read ? t.connected(repository) : t.connectedNotRead(repository),
      tone: "success",
      group: "integrations",
    });
    router.replace("/integrations");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid gap-1">
        <h3 className="font-display text-md font-strong">{t.chooseTitle}</h3>
        <p className="max-w-[62ch] text-text-2">{t.chooseBody}</p>
      </div>
      <RepositoryList
        account={account}
        loaded={byAccount[account.id]}
        search={search}
        onSearch={setSearch}
        chosen={fullName ?? null}
        onChoose={(repository) => choose(repository)}
        onRetry={retry}
        timeZone={timeZone}
        canInstall={canInstall}
        switcher={
          <AccountSwitcher
            accounts={accounts}
            account={account}
            canInstall={canInstall}
            onSwitch={switchAccount}
          />
        }
      />
      {chosen ? (
        <div className="grid max-w-sm gap-3">
          {/* The search can hide the chosen row, and this is what the button connects. */}
          <p className="font-medium [overflow-wrap:anywhere]" data-testid="chosen-repository">
            {chosen.repository.fullName}
          </p>
          <Field
            id="gh-branch"
            label={t.branchLabel}
            help={branchesRead?.branches ? undefined : branchesRead ? t.branchesFailed : t.branchesLoading}
          >
            <select
              className={selectClass}
              value={chosen.branch}
              onChange={(e) => choose(chosen.repository, e.target.value)}
            >
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </Field>
        </div>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      <div>
        <Button variant="primary" type="submit" disabled={busy || !chosen} className="min-h-9 px-4">
          {busy ? t.connecting : t.connect}
        </Button>
      </div>
    </form>
  );
}
