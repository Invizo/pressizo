"use client";

import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  buttonClasses,
  useToast,
  GitHubMark,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { Alert } from "./alert";
import { send } from "./send";

/** One GitHub account that has the App. Only approved ones are used. */
export type AccountView = {
  id: string;
  login: string;
  /** Null when GitHub has not said yet which kind of account it is. */
  personal: boolean | null;
  approved: boolean;
  suspended: boolean;
  inUse: boolean;
};

function AccountRow({
  account,
  canSetup,
  csrfToken,
}: {
  account: AccountView;
  canSetup: boolean;
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<null | "approve" | "remove">(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "approve" | "remove") {
    if (busy) return;
    setBusy(kind);
    setError(null);
    const path = `/api/github/installations/${account.id}`;
    const result =
      kind === "approve"
        ? await send(`${path}/approve`, csrfToken)
        : await send(path, csrfToken, undefined, "DELETE");
    setBusy(null);
    if (!result.ok) setError(result.message ?? t.failed);
    else {
      const done = kind === "approve" ? t.approved : account.approved ? t.removedAccount : t.declined;
      toast.show({ title: done(account.login), tone: "success" });
    }
    router.refresh();
  }

  const badge = account.suspended
    ? { tone: "crit" as const, label: t.accountSuspended }
    : account.approved
      ? { tone: "ok" as const, label: t.accountApproved }
      : { tone: "warn" as const, label: t.accountPending };
  const help = account.suspended
    ? t.accountSuspendedHelp
    : !account.approved && !canSetup
      ? t.accountOwnerOnly
      : null;

  return (
    <li className="grid gap-2 rounded-md bg-surface-2 px-3 py-2" data-account={account.login}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <p className="font-strong [overflow-wrap:anywhere]">{account.login}</p>
          <p className="text-xs text-text-2">
            {[
              account.personal === null ? null : account.personal ? t.accountPersonal : t.accountOrganization,
              account.inUse ? t.accountInUse : null,
            ]
              .filter(Boolean)
              .join(". ")}
          </p>
        </div>
        <Badge tone={badge.tone}>{badge.label}</Badge>
        {canSetup && !account.approved ? (
          <div className="flex flex-wrap gap-2">
            {account.suspended ? null : (
              <Button
                variant="primary"
                onClick={() => run("approve")}
                disabled={busy !== null}
                aria-label={`${t.approve} ${account.login}`}
              >
                {busy === "approve" ? t.approving : t.approve}
              </Button>
            )}
            <Button
              onClick={() => run("remove")}
              disabled={busy !== null}
              aria-label={`${t.decline} ${account.login}`}
            >
              {t.decline}
            </Button>
          </div>
        ) : null}
        {canSetup && account.approved && !account.inUse ? (
          <Dialog>
            <DialogTrigger asChild>
              <Button aria-label={`${t.removeAccount} ${account.login}`}>{t.removeAccount}</Button>
            </DialogTrigger>
            <DialogContent
              title={t.removeAccountTitle(account.login)}
              description={t.removeAccountBody}
              footer={
                <>
                  <DialogClose asChild>
                    <Button>{t.cancel}</Button>
                  </DialogClose>
                  <Button variant="critical" onClick={() => run("remove")} disabled={busy !== null}>
                    {t.removeAccount}
                  </Button>
                </>
              }
            >
              {null}
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
      {help ? <p className="max-w-[62ch] text-xs text-text-2">{help}</p> : null}
      {error ? <Alert>{error}</Alert> : null}
    </li>
  );
}

export function Accounts({
  accounts,
  canInstall,
  mayBePrivate,
  canSetup,
  csrfToken,
}: {
  accounts: AccountView[];
  canInstall: boolean;
  /** An App made before December 2026 can be installed only by the account that owns it. */
  mayBePrivate: boolean;
  canSetup: boolean;
  csrfToken: string;
}) {
  return (
    <div className="grid gap-3">
      {accounts.length > 0 ? (
        <>
          <div className="grid gap-1">
            <h3 className="font-strong">{t.accountsHeading}</h3>
            <p className="max-w-[62ch] text-text-2">{t.accountsBody}</p>
          </div>
          <ul className="m-0 grid list-none gap-2 p-0" data-testid="github-accounts">
            {accounts.map((a) => (
              <AccountRow key={a.id} account={a} canSetup={canSetup} csrfToken={csrfToken} />
            ))}
          </ul>
        </>
      ) : null}
      {canInstall ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <a
              href="/api/github/install"
              className={buttonClasses(accounts.length === 0 ? "primary" : "default", "min-h-9 px-4")}
            >
              {accounts.length === 0 ? (
                <>
                  <GitHubMark size={18} />
                  {t.connectGithub}
                </>
              ) : (
                t.addAccount
              )}
            </a>
            <a href="/api/github/find" className={buttonClasses("plain", "min-h-9")}>
              {t.findAccounts}
            </a>
          </div>
          {mayBePrivate ? <p className="max-w-[62ch] text-xs text-text-2">{t.privateAppHelp}</p> : null}
        </div>
      ) : (
        <p className="max-w-[62ch] text-text-2">{t.clientMissing}</p>
      )}
    </div>
  );
}
