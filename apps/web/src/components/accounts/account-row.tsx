"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useToast,
} from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import type { AccountItem, NetworkView } from "./accounts-manager";
import { call, leaveForSignIn } from "./api";
import { ConnectDialog } from "./connect-dialog";
import { AppCells, MoreCell, RowAlert, WhoCell } from "./ledger";
import { hasLink, type Column } from "./links";
import { useAccountLinks } from "./use-account-links";

export const reconnectId = (accountId: string) => `reconnect-${accountId}`;

type Popup = "sign-in" | "disconnect";

/** The cells of one account: who it is, the apps it posts for, and everything else under More. */
export function AccountCells({
  account,
  network,
  columns,
  canCompany,
  canWrite,
  csrfToken,
  onGone,
}: {
  account: AccountItem;
  network: NetworkView;
  columns: Column[];
  canCompany: boolean;
  canWrite: boolean;
  csrfToken: string;
  /** The account was disconnected, so its row, and the focus in it, are about to go. */
  onGone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const chosen = useRef<Popup | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  /** The popups are opened from the menu, so they have no trigger of their own to go back to. */
  const backToMore = (event: Event) => {
    event.preventDefault();
    more.current?.focus();
  };
  const { shown, toggle, error, setError, lastOne } = useAccountLinks({
    accountId: account.id,
    links: { apps: account.apps, company: account.company },
    csrfToken,
    onSaved: (changed, now, undo) => {
      const only = changed.length === 1 ? columns.find((c) => c.key === changed[0]) : undefined;
      toast.show({
        title: only
          ? t.postsForChanged(account.name, account.networkName, only.inSentence, hasLink(now, only.key))
          : t.linksSaved(account.name),
        tone: "success",
        group: "account-links",
        action: { label: t.undo, altText: t.undoHint, onSelect: undo },
      });
    },
  });

  async function reconnect() {
    if (network.id === "bluesky") return setPopup("sign-in");
    setBusy(true);
    setError(null);
    const problem = await leaveForSignIn(network.id, csrfToken);
    if (problem === null) return; // The browser is leaving: the button stays busy until it has.
    setBusy(false);
    setError(problem);
  }

  async function disconnect() {
    if (busy) return;
    setPopup(null);
    setBusy(true);
    setError(null);
    const result = await call("DELETE", `/api/accounts/${account.id}`, csrfToken);
    setBusy(false);
    if (!result.ok) return setError(result.message ?? t.failed);
    toast.show({ title: String(result.data?.message ?? ""), tone: "success" });
    onGone();
    router.refresh();
  }

  const lost = account.status === "reconnect_needed";
  return (
    <>
      <WhoCell>
        <p className="pr-14 text-md font-medium [overflow-wrap:anywhere] @4xl:pr-0">{account.name}</p>
        <p className="pr-14 text-xs text-text-2 [overflow-wrap:anywhere] @4xl:pr-0">
          {t.kind[account.kind] ?? account.kind}
          {account.handle ? `, ${account.handle}` : ""}
        </p>
        {lost ? (
          <div className="mt-2 grid justify-items-start gap-2 rounded-md bg-crit-bg px-3 py-2.5 text-xs text-crit">
            <p>
              <strong className="block font-strong" data-testid="account-status">
                {t.statusReconnect}
              </strong>
              {t.reconnectBody(account.networkName, account.paused)}
            </p>
            <Button
              id={reconnectId(account.id)}
              variant="primary"
              onClick={reconnect}
              disabled={busy}
              aria-label={t.reconnectButton(account.name)}
            >
              {busy ? t.redirecting : t.reconnect}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-text-2">
            <span data-testid="account-status">{t.statusConnected}</span>
            {account.connectedByName ? ` ${t.byName(account.connectedByName)}` : ""}
          </p>
        )}
        {error ? <RowAlert>{error}</RowAlert> : null}
        {lastOne ? <RowAlert tone="warn">{t.lastLink(account.name, canCompany)}</RowAlert> : null}
      </WhoCell>
      <AppCells
        rowId={account.id}
        account={account.name}
        network={account.networkName}
        columns={columns}
        links={shown}
        onToggle={(key) => toggle([key])}
      />
      <MoreCell>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={more} variant="plain" aria-label={t.moreFor(account.name, account.networkName)}>
              {t.more}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            // The popup opens once the menu is closed: two of them at once would both hold on to the focus.
            onCloseAutoFocus={() => {
              if (chosen.current) setPopup(chosen.current);
              chosen.current = null;
            }}
          >
            {canWrite && !lost ? (
              <DropdownMenuItem asChild>
                <Link href={`/compose?account=${account.id}`} className="no-underline">
                  {t.writePost}
                </Link>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={() => (chosen.current = "sign-in")}>{t.signInAgain}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => (chosen.current = "disconnect")}>
              {t.disconnect}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ConnectDialog
          network={network}
          csrfToken={csrfToken}
          open={popup === "sign-in"}
          onOpenChange={(open) => setPopup(open ? "sign-in" : null)}
          onCloseAutoFocus={backToMore}
        />
        <Dialog open={popup === "disconnect"} onOpenChange={(open) => setPopup(open ? "disconnect" : null)}>
          <DialogContent
            title={t.disconnectTitle(account.name)}
            description={t.disconnectBody}
            onCloseAutoFocus={backToMore}
            footer={
              <>
                <DialogClose asChild>
                  <Button>{t.cancel}</Button>
                </DialogClose>
                <Button variant="critical" onClick={disconnect}>
                  {t.disconnectConfirm}
                </Button>
              </>
            }
          />
        </Dialog>
      </MoreCell>
    </>
  );
}
