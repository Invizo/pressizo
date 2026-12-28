"use client";

import { Button, CheckIcon, EmptyState, buttonClasses } from "@studio/ui";
import { NETWORK_NAMES } from "@studio/networks/media-limits";
import { useId, type RefObject } from "react";
import { composeText as t } from "../../lib/compose-text";
import { NetworkMark } from "../accounts/network-mark";
import type { ComposeAccount } from "./composer";

type Props = {
  box: RefObject<HTMLFieldSetElement | null>;
  accounts: ComposeAccount[];
  chosen: string[];
  /** Somebody tried to send without an account. */
  asked: boolean;
  /** The member may connect accounts, so an empty list leads them to Accounts instead of to somebody else. */
  canAccounts: boolean;
  onChange: (ids: string[]) => void;
  /** Keeps what was written before the page is left for Accounts. */
  onConnect: (e: React.MouseEvent<HTMLAnchorElement>) => void;
};

/** The accounts of the post. A choice is a check box with the look of a chip, so all of them fit above the text. */
export function PostTo({ box, accounts, chosen, asked, canAccounts, onChange, onConnect }: Props) {
  const uid = useId();
  const usable = accounts.filter((a) => a.status === "connected").map((a) => a.id);
  const broken = accounts.filter((a) => a.status !== "connected");
  const paused = accounts.filter((a) => a.paused && chosen.includes(a.id)).map((a) => a.name);
  const all = usable.length > 0 && usable.every((id) => chosen.includes(id));
  const askNow = asked && chosen.length === 0 && usable.length > 0;
  return (
    <fieldset
      ref={box}
      tabIndex={-1}
      aria-describedby={askNow ? `${uid}-none` : undefined}
      className="grid min-w-0 scroll-mt-32 gap-2 border-b border-border px-5 py-4 phone:px-4"
    >
      <legend className="sr-only">{t.accountsLegend}</legend>
      {accounts.length === 0 ? (
        <EmptyState
          title={t.noAccountsTitle}
          description={canAccounts ? t.noAccountsBody : t.noAccountsOthers}
          action={
            canAccounts ? (
              <a href="/accounts" className={buttonClasses("default")} onClick={onConnect}>
                {t.connectAccount}
              </a>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span aria-hidden="true" className="mr-1 text-sm text-text-2">
            {t.accountsLegend}
          </span>
          {accounts.map((a) => {
            const on = chosen.includes(a.id);
            const off = a.status !== "connected";
            return (
              <label
                key={a.id}
                htmlFor={`${uid}-${a.id}`}
                title={a.handle ? `${NETWORK_NAMES[a.network]} ${a.handle}` : NETWORK_NAMES[a.network]}
                className="relative inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-border px-2 text-sm font-medium text-text-2 transition-colors duration-(--motion-fast) hover:border-input-border hover:text-text active:bg-pressed has-[:checked]:border-primary has-[:checked]:bg-nav-on has-[:checked]:text-text has-[:disabled]:cursor-not-allowed has-[:disabled]:border-dashed has-[:disabled]:bg-surface-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-focus touch:min-h-tap"
              >
                <input
                  id={`${uid}-${a.id}`}
                  type="checkbox"
                  className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                  checked={on}
                  disabled={off}
                  aria-describedby={off ? `${uid}-broken-${a.id}` : undefined}
                  onChange={() => onChange(on ? chosen.filter((id) => id !== a.id) : [...chosen, a.id])}
                />
                <NetworkMark network={a.network} size={14} />
                <span className="truncate">{a.name}</span>
                <span className="sr-only">
                  {NETWORK_NAMES[a.network]} {a.handle}
                </span>
                {a.paused ? <span className="text-xs font-normal text-text-2">{t.paused}</span> : null}
                {on ? <CheckIcon size={14} className="flex-none text-primary" /> : null}
              </label>
            );
          })}
          {usable.length > 2 ? (
            <Button
              variant="plain"
              className="px-2!"
              aria-label={all ? t.chooseNoneLabel : t.chooseAllLabel}
              onClick={() => onChange(all ? [] : [...new Set([...chosen, ...usable])])}
            >
              {all ? t.chooseNone : t.chooseAll}
            </Button>
          ) : null}
        </div>
      )}
      {broken.map((a) => (
        <p key={a.id} id={`${uid}-broken-${a.id}`} className="text-xs text-crit">
          <span className="font-medium">{a.name}: </span>
          <span>{canAccounts ? t.reconnectSelf : t.reconnect}</span>
        </p>
      ))}
      {askNow ? (
        <p
          id={`${uid}-none`}
          role="alert"
          className="scroll-mt-32 rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit"
        >
          {t.noAccountChosen}
        </p>
      ) : null}
      {paused.length > 0 ? (
        <div className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn" data-testid="paused-note">
          <p className="[overflow-wrap:anywhere]">{t.pausedNote(paused)}</p>
          {canAccounts ? (
            <a href="/queue" className="inline-flex min-h-8 items-center text-warn underline touch:min-h-tap">
              {t.pausedLink}
            </a>
          ) : (
            <p>{t.pausedOthers}</p>
          )}
        </div>
      ) : null}
    </fieldset>
  );
}
