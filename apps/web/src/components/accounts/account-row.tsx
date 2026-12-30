"use client";

import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  MoreIcon,
  cn,
  useToast,
} from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import type { AccountItem, NetworkView } from "./accounts-manager";
import { call, leaveForSignIn } from "./api";
import { ConnectDialog } from "./connect-dialog";
import { AccountPicture } from "./account-picture";
import { hasLink, type Column } from "./links";
import { PostsFor } from "./posts-for";
import { useAccountLinks } from "./use-account-links";

export const reconnectId = (accountId: string) => `reconnect-${accountId}`;

type Popup = "sign-in" | "disconnect";

/** The columns of a row, shared with the names above them: picture, account, what it posts for, menu. */
export const rowGrid = "@xl:grid-cols-[2.5rem_minmax(0,1fr)_14.5rem_2rem]";

/** One account: who it is, what it posts for, and everything else in its menu. */
export function AccountRow({
  account,
  network,
  columns,
  canCompany,
  canWrite,
  showPaused,
  csrfToken,
  onGone,
}: {
  account: AccountItem;
  network: NetworkView;
  columns: Column[];
  canCompany: boolean;
  canWrite: boolean;
  /** Some queues are paused and others are not, so each row says it of its own. */
  showPaused: boolean;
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
  const { shown, toggle, error, setError, lastOne, forgetLastOne } = useAccountLinks({
    accountId: account.id,
    // Someone who may not choose the company does not send it either: the server keeps it as it is.
    links: { apps: account.apps, company: canCompany && account.company },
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
    <li
      data-testid="account-row"
      className={cn(
        "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-border px-4 py-3 first:border-t-0",
        rowGrid,
      )}
    >
      <AccountPicture name={account.name} src={account.picture} network={account.network} />
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-md font-medium">
          {account.name}
          {lost ? (
            <Badge tone="crit" data-testid="account-status">
              {t.statusReconnect}
            </Badge>
          ) : (
            // The normal state: a sentence above the list says it once for everybody who can see the page.
            <span className="sr-only" data-testid="account-status">
              {t.statusConnected}
            </span>
          )}
          {!lost && showPaused && account.queuePaused ? <Badge>{t.queuePaused}</Badge> : null}
        </p>
        <p className="text-xs text-text-2">
          <span className="sr-only">{account.networkName}, </span>
          {t.kind[account.kind] ?? account.kind}
          {account.handle ? `, ${account.handle}` : ""}
        </p>
      </div>
      {account.manageable ? (
        <PostsFor
          id={account.id}
          account={account.name}
          network={account.networkName}
          columns={columns}
          links={shown}
          canCompany={canCompany}
          lastOne={lastOne}
          error={error}
          onToggle={(key) => toggle([key])}
          onClose={forgetLastOne}
          className="col-span-2 col-start-2 row-start-2 justify-self-start @xl:col-span-1 @xl:col-start-3 @xl:row-start-1 @xl:w-full"
        />
      ) : (
        <p className="col-span-2 col-start-2 row-start-2 text-sm @xl:col-span-1 @xl:col-start-3 @xl:row-start-1">
          <span className="text-text-2 @xl:sr-only">{t.postsForColumn} </span>
          {t.company}
          <span className="block text-xs text-text-2">{t.companyOnly}</span>
        </p>
      )}
      <div className="col-start-3 row-start-1 @xl:col-start-4">
        {account.manageable || account.connectedByName || (canWrite && !lost) ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={more}
                variant="plain"
                size="icon"
                className="text-text-2 hover:bg-hover hover:text-text"
                aria-label={t.moreFor(account.name, account.networkName)}
              >
                <MoreIcon size={18} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              // The popup opens once the menu is closed: two of them at once would both hold on to the focus.
              onCloseAutoFocus={() => {
                if (chosen.current) setPopup(chosen.current);
                chosen.current = null;
              }}
            >
              {account.connectedByName ? (
                <DropdownMenuLabel>{t.connectedBy(account.connectedByName)}</DropdownMenuLabel>
              ) : null}
              {canWrite && !lost ? (
                <DropdownMenuItem asChild>
                  <Link href={`/compose?account=${account.id}`} className="no-underline">
                    {t.writePost}
                  </Link>
                </DropdownMenuItem>
              ) : null}
              {account.manageable ? (
                <>
                  <DropdownMenuItem onSelect={() => (chosen.current = "sign-in")}>
                    {t.signInAgain}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => (chosen.current = "disconnect")}>
                    {t.disconnect}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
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
      </div>
      {lost ? (
        <div className="col-span-full flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md bg-crit-bg px-3 py-2.5 text-xs text-crit">
          <p className="max-w-[60ch]">
            {account.manageable
              ? t.reconnectBody(account.networkName, account.paused)
              : t.companyLost(account.networkName)}
          </p>
          {account.manageable ? (
            <Button
              id={reconnectId(account.id)}
              variant="primary"
              onClick={reconnect}
              disabled={busy}
              aria-label={t.reconnectButton(account.name)}
            >
              {busy ? t.redirecting : t.reconnect}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
