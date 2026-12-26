"use client";

import { Button, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import type { AppChoice, PendingItem } from "./accounts-manager";
import { call } from "./api";
import { AppCells, Group, NetworkCell, RowAlert, Row, WhoCell, wideCell } from "./ledger";
import { flip, isEmpty, ownApp, type Column, type Links } from "./links";

type Choice = { chosen: boolean; links: Links };

/** The accounts a sign-in found, in the list where they will stay. Each one is chosen with its own apps. */
export function FoundAccounts({
  pending,
  apps,
  columns,
  canCompany,
  csrfToken,
  onDone,
}: {
  pending: PendingItem;
  apps: AppChoice[];
  columns: Column[];
  canCompany: boolean;
  csrfToken: string;
  /** Saved or dropped: this block, and the focus in it, are about to go. */
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(
      pending.targets.map((target) => [
        target.externalId,
        {
          chosen: pending.targets.length === 1,
          links: target.links ?? { apps: ownApp(target.name, apps), company: false },
        },
      ]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The member comes back from the network to the top of the page; what they came back for may be further down.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "center" });
  }, []);

  const rowId = (externalId: string) => `${id}-${externalId}`;
  const chosen = pending.targets.filter((x) => choices[x.externalId]!.chosen);

  function change(externalId: string, next: (now: Choice) => Choice) {
    setError(null);
    setChoices((all) => ({ ...all, [externalId]: next(all[externalId]!) }));
  }

  function refuse(message: string, focusId: string | undefined) {
    setError(message);
    if (focusId) document.getElementById(focusId)?.focus();
  }

  async function confirm() {
    if (busy) return;
    if (chosen.length === 0)
      return refuse(t.chooseOne, pending.targets[0] && `${rowId(pending.targets[0].externalId)}-pick`);
    const without = chosen.find((x) => isEmpty(choices[x.externalId]!.links));
    if (without)
      return refuse(
        t.choosePostsFor(without.name, canCompany),
        columns[0] && `${rowId(without.externalId)}-${columns[0].key}`,
      );
    setBusy(true);
    setError(null);
    const result = await call("POST", `/api/accounts/pending/${pending.id}/confirm`, csrfToken, {
      accounts: chosen.map((x) => ({ externalId: x.externalId, ...choices[x.externalId]!.links })),
    });
    if (!result.ok) {
      setBusy(false);
      return setError(result.message ?? t.failed);
    }
    toast.show({ title: t.accountsConnected(chosen.length), tone: "success" });
    leave();
  }

  async function discard() {
    setBusy(true);
    await call("DELETE", `/api/accounts/pending/${pending.id}`, csrfToken);
    leave();
  }

  /** The buttons stay off: this block is still here until the page has loaded again. */
  function leave() {
    onDone();
    router.replace("/accounts");
    router.refresh();
  }

  return (
    <Group className="bg-surface-2" data-testid="pending-panel">
      <Row>
        <NetworkCell
          networks={[{ id: pending.network, name: pending.networkName }]}
          rows={pending.targets.length + 2}
        />
        <td colSpan={columns.length + 2} className={wideCell}>
          <div className="pt-1.5 @4xl:pr-4 @4xl:pt-3.5">
            <h2 ref={heading} tabIndex={-1} className="font-sans text-md font-strong outline-none">
              {t.found(pending.networkName, pending.targets.length)}
            </h2>
            <p>{t.pendingBody}</p>
          </div>
        </td>
      </Row>
      {pending.targets.map((target) => {
        const choice = choices[target.externalId]!;
        const pick = `${rowId(target.externalId)}-pick`;
        return (
          <Row key={target.externalId}>
            <WhoCell>
              <label htmlFor={pick} className="flex items-start gap-2.5 touch:min-h-tap">
                <input
                  id={pick}
                  type="checkbox"
                  className="mt-0.5 size-4.5 flex-none touch:size-5"
                  aria-label={t.connectTarget(target.name)}
                  aria-describedby={`${pick}-about`}
                  checked={choice.chosen}
                  onChange={() => change(target.externalId, (now) => ({ ...now, chosen: !now.chosen }))}
                />
                <span className="[overflow-wrap:anywhere]">
                  <span className="block text-md font-medium">{target.name}</span>
                  <span id={`${pick}-about`} className="block text-xs text-text-2">
                    {t.kind[target.kind] ?? target.kind}
                    {target.handle ? `, ${target.handle}` : ""}
                    {target.alreadyConnected ? `. ${t.alreadyConnected}` : ""}
                  </span>
                </span>
              </label>
            </WhoCell>
            <AppCells
              rowId={rowId(target.externalId)}
              account={target.name}
              network={pending.networkName}
              columns={columns}
              links={choice.links}
              onToggle={(key) =>
                change(target.externalId, (now) => {
                  const links = flip(now.links, [key]);
                  // Ticking an app for an account means wanting the account.
                  const added =
                    links.apps.length > now.links.apps.length || links.company > now.links.company;
                  return { chosen: now.chosen || added, links };
                })
              }
            />
            <td className="hidden @4xl:table-cell" />
          </Row>
        );
      })}
      <Row>
        <td colSpan={columns.length + 2} className={wideCell}>
          <div className="pb-2 pt-1.5 @4xl:pb-4 @4xl:pr-4">
            {columns.length <= (canCompany ? 1 : 0) ? (
              <p className="mb-2 max-w-[68ch]">{canCompany ? t.noSocialApps : t.noSocialAppsScoped}</p>
            ) : null}
            {error ? (
              <div className="mb-2.5 max-w-[56ch]">
                <RowAlert>{error}</RowAlert>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={confirm} disabled={busy}>
                {busy ? t.connecting : t.confirmConnect(chosen.length)}
              </Button>
              <Button onClick={discard} disabled={busy}>
                {t.discard}
              </Button>
            </div>
          </div>
        </td>
      </Row>
    </Group>
  );
}
