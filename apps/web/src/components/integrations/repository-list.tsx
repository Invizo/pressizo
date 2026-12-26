"use client";

import {
  Button,
  CheckIcon,
  Command,
  CommandInput,
  CommandItem,
  CommandList,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  LockIcon,
  SearchIcon,
  SelectorIcon,
  buttonClasses,
  controlClass,
  cn,
} from "@studio/ui";
import type { ReactNode } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import type { AccountView } from "./accounts";
import { Alert } from "./alert";

export type RepositoryView = {
  fullName: string;
  name: string;
  defaultBranch: string;
  private: boolean;
  /** ISO time of the last push, or null when there was none. */
  pushedAt: string | null;
};
/** What is known about one account's repositories: nothing yet, the list, or why GitHub gave none. */
export type Loaded = { repositories: RepositoryView[] } | { problem: string } | undefined;

/** More rows than this are not drawn. The search still goes through all of them. */
const SHOWN = 100;

export function matching(repositories: RepositoryView[], search: string): RepositoryView[] {
  const wanted = search.trim().toLowerCase();
  return wanted ? repositories.filter((r) => r.name.toLowerCase().includes(wanted)) : repositories;
}

export function AccountSwitcher({
  accounts,
  account,
  canInstall,
  onSwitch,
}: {
  accounts: AccountView[];
  account: AccountView;
  canInstall: boolean;
  onSwitch: (id: string) => void;
}) {
  return (
    <div className="grid content-start gap-1">
      <span id="gh-account-label" className="text-sm text-text">
        {t.accountLabel}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-labelledby="gh-account-label gh-account-name"
          className={buttonClasses("default", "min-h-9 w-full text-sm")}
        >
          <span id="gh-account-name" className="min-w-0 flex-1 truncate text-left">
            {account.login}
          </span>
          <SelectorIcon size={16} className="flex-none text-text-2" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-[calc(100vw-2rem)]">
          <DropdownMenuRadioGroup value={account.id} onValueChange={onSwitch}>
            {accounts.map((a) => (
              <DropdownMenuRadioItem key={a.id} value={a.id}>
                <span className="[overflow-wrap:anywhere]">{a.login}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {canInstall ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <a href="/api/github/install" className="no-underline">
                  {t.manageAccounts}
                </a>
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Row({
  repository,
  chosen,
  changed,
  onChoose,
}: {
  repository: RepositoryView;
  chosen: boolean;
  changed: string;
  onChoose: () => void;
}) {
  return (
    <CommandItem
      value={repository.fullName}
      onSelect={onChoose}
      aria-checked={chosen}
      // The row that Enter would choose is marked only while the search field has the focus. Without that the first row
      // looks chosen when the page opens.
      className={cn(
        "cursor-pointer gap-2 group-[:not(:has(:focus-visible))]/repositories:not-hover:data-[selected=true]:bg-transparent",
        chosen && "font-medium",
      )}
    >
      <span className="grid size-5 flex-none place-items-center text-ok">
        {chosen ? <CheckIcon size={18} /> : null}
      </span>
      <span className="grid min-w-0 flex-1 gap-x-4 desktop:flex desktop:items-center">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{repository.name}</span>
        <span className="flex items-center gap-3 text-xs font-normal text-text-2">
          <span className="inline-flex items-center gap-1">
            {repository.private ? <LockIcon size={14} /> : null}
            {repository.private ? t.repositoryPrivate : t.repositoryPublic}
          </span>
          <span>{changed}</span>
        </span>
      </span>
    </CommandItem>
  );
}

/** The account's repositories with a search over all of them. Arrow keys and Enter work from the search field. */
export function RepositoryList({
  account,
  loaded,
  search,
  onSearch,
  chosen,
  onChoose,
  onRetry,
  timeZone,
  canInstall,
  switcher,
}: {
  account: AccountView;
  loaded: Loaded;
  search: string;
  onSearch: (search: string) => void;
  chosen: string | null;
  onChoose: (repository: RepositoryView) => void;
  onRetry: () => void;
  timeZone: string;
  /** Whether the switcher holds Manage accounts, which the line below the list names. */
  canInstall: boolean;
  /** The account switcher, which stands beside the search field. */
  switcher: ReactNode;
}) {
  const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone });
  const all = loaded && "repositories" in loaded ? loaded.repositories : [];
  const found = matching(all, search);
  const shown = found.slice(0, SHOWN);

  return (
    <Command label={t.repositoryLabel} shouldFilter={false} loop className="group/repositories grid gap-3">
      <div className="grid gap-3 desktop:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        {switcher}
        <label className="grid content-start gap-1">
          <span className="text-sm text-text">{t.repositoryLabel}</span>
          <span className="relative">
            <SearchIcon
              size={16}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-2"
            />
            <CommandInput
              value={search}
              onValueChange={onSearch}
              placeholder={t.searchPlaceholder}
              disabled={all.length === 0}
              // CommandInput is drawn for the command palette: only a line below, and taller. Here it is a form field.
              className={cn(controlClass, "min-h-9! border! border-input-border! pl-8! touch:min-h-tap!")}
            />
          </span>
        </label>
      </div>
      {loaded && "problem" in loaded ? (
        <div className="grid justify-items-start gap-2">
          <Alert>{t.repositoriesFailed(account.login, loaded.problem)}</Alert>
          <Button onClick={onRetry}>{t.tryAgain}</Button>
        </div>
      ) : (
        <div className="grid gap-2">
          <div className="min-h-24 rounded-md border border-border" data-testid="repository-list">
            {!loaded ? (
              <p role="status" className="px-3 py-3 text-text-2">
                {t.repositoriesLoading(account.login)}
              </p>
            ) : all.length === 0 ? (
              <p className="max-w-[62ch] px-3 py-3 text-text-2">{t.noRepositories(account.login)}</p>
            ) : found.length === 0 ? (
              <p role="status" className="px-3 py-3 text-text-2 [overflow-wrap:anywhere]">
                {t.noMatch(account.login, search.trim())}
              </p>
            ) : null}
            <CommandList className="max-h-72" hidden={shown.length === 0}>
              {shown.map((r) => (
                <Row
                  key={r.fullName}
                  repository={r}
                  chosen={r.fullName === chosen}
                  changed={
                    r.pushedAt ? t.repositoryChanged(day.format(new Date(r.pushedAt))) : t.repositoryUnchanged
                  }
                  onChoose={() => onChoose(r)}
                />
              ))}
            </CommandList>
          </div>
          {all.length > 0 ? (
            <p className="text-xs text-text-2">
              {found.length > 0 ? `${t.repositoriesShown(shown.length, found.length)} ` : null}
              {canInstall ? t.notInList : null}
            </p>
          ) : null}
        </div>
      )}
    </Command>
  );
}
