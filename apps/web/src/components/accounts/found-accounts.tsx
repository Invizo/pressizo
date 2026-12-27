"use client";

import { Button, selectClass, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import { initialsOf } from "../avatar";
import type { AppChoice, PendingItem } from "./accounts-manager";
import { call } from "./api";
import { Group, NetworkCell, RowAlert, Row, wideCell } from "./ledger";
import { isEmpty, startLinks, usable, type Links } from "./links";

type Found = PendingItem["targets"][number];

/** The page's own picture, or its first letters. The name stands beside it, so it says nothing to a screen reader. */
function Picture({ target }: { target: Found }) {
  const [failed, setFailed] = useState(false);
  const shape = "size-10 flex-none rounded-full";
  return target.picture && !failed ? (
    <img
      // The picture may have failed before the page was ready to hear of it.
      ref={(img) => {
        if (img?.complete && img.naturalWidth === 0 && img.currentSrc) setFailed(true);
      }}
      src={target.picture}
      alt=""
      width={40}
      height={40}
      onError={() => setFailed(true)}
      className={`${shape} object-cover`}
    />
  ) : (
    <span
      aria-hidden="true"
      className={`${shape} grid place-items-center bg-neutral-bg text-sm font-strong text-text`}
    >
      {initialsOf(target.name, target.name)}
    </span>
  );
}

/**
 * The accounts a sign-in found, as cards in the list where they will stay. A card asks one thing: connect it or not.
 * What it posts for is settled by its name, said on the card, and changed in the list afterwards.
 */
export function FoundAccounts({
  pending,
  apps,
  rest,
  canCompany,
  csrfToken,
  onDone,
}: {
  pending: PendingItem;
  apps: AppChoice[];
  /** The columns of the list beside the network's. */
  rest: number;
  canCompany: boolean;
  csrfToken: string;
  /** Saved or dropped: this block, and the focus in it, are about to go. */
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const firstCard = useRef<HTMLInputElement>(null);
  const question = useRef<HTMLSelectElement>(null);
  const [picked, setPicked] = useState<string[]>(() =>
    pending.targets.length === 1 ? [pending.targets[0]!.externalId] : [],
  );
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The member comes back from the network to the top of the page; what they came back for may be further down.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "center" });
  }, []);

  const choices = usable(apps);
  const found = pending.targets.map((target) => ({ target, links: startLinks(target, apps, canCompany) }));
  const chosen = found.filter((x) => picked.includes(x.target.externalId));
  // Only for a member who may not choose the whole company: accounts no app of theirs is named after.
  const open = chosen.filter((x) => isEmpty(x.links)).map((x) => x.target.name);
  const nowhere = choices.length === 0 && found.some((x) => isEmpty(x.links));

  const namesOf = (links: Links) => [
    ...links.apps.map((slug) => apps.find((a) => a.slug === slug)?.name ?? slug),
    ...(links.company ? [t.companyInSentence] : []),
  ];

  function toggle(externalId: string) {
    setError(null);
    setPicked((now) =>
      now.includes(externalId) ? now.filter((x) => x !== externalId) : [...now, externalId],
    );
  }

  function refuse(message: string, field: HTMLElement | null) {
    setError(message);
    field?.focus();
  }

  async function confirm() {
    if (busy) return;
    if (chosen.length === 0) return refuse(t.chooseOne, firstCard.current);
    if (open.length > 0 && !answer) return refuse(t.choosePostsFor(open), question.current);
    setBusy(true);
    setError(null);
    const result = await call("POST", `/api/accounts/pending/${pending.id}/confirm`, csrfToken, {
      accounts: chosen.map(({ target, links }) => ({
        externalId: target.externalId,
        ...(isEmpty(links) ? { apps: [answer], company: false } : links),
      })),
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
        <NetworkCell networks={[{ id: pending.network, name: pending.networkName }]} />
        <td colSpan={rest} className={wideCell}>
          <div className="grid gap-3 pb-2 pt-1.5 @4xl:pb-4 @4xl:pr-4 @4xl:pt-3.5">
            <div>
              <h2
                id={`${id}-title`}
                ref={heading}
                tabIndex={-1}
                className="font-sans text-md font-strong outline-none"
              >
                {t.found(pending.networkName, pending.targets.length)}
              </h2>
              <p>{t.pendingBody(pending.targets.length)}</p>
            </div>
            <div
              role="group"
              aria-labelledby={`${id}-title`}
              className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2.5"
            >
              {found.map(({ target, links }, i) => (
                <label
                  key={target.externalId}
                  className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-surface p-3 transition-colors duration-(--motion-fast) hover:bg-hover has-checked:border-primary has-checked:ring-1 has-checked:ring-primary"
                >
                  <Picture target={target} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="block text-md font-medium">{target.name}</span>
                    <span id={`${id}-${i}`} className="block text-xs text-text-2">
                      <span className="block">
                        {t.kind[target.kind] ?? target.kind}
                        {target.handle ? `, ${target.handle}` : ""}
                      </span>
                      {isEmpty(links) ? null : <span className="block">{t.willPostFor(namesOf(links))}</span>}
                      {target.alreadyConnected ? <span className="block">{t.alreadyConnected}</span> : null}
                    </span>
                  </span>
                  <input
                    ref={i === 0 ? firstCard : undefined}
                    type="checkbox"
                    className="mt-0.5 size-4.5 flex-none touch:size-5"
                    aria-label={t.connectTarget(target.name)}
                    aria-describedby={`${id}-${i}`}
                    checked={picked.includes(target.externalId)}
                    onChange={() => toggle(target.externalId)}
                  />
                </label>
              ))}
            </div>
            {nowhere ? (
              <p className="max-w-[68ch]">{t.noSocialAppsScoped}</p>
            ) : (
              <p className="max-w-[68ch] text-text-2">{canCompany ? t.settledByName : t.changeLater}</p>
            )}
            {open.length > 0 && choices.length > 0 ? (
              <label className="grid max-w-[40ch] gap-1">
                <span className="font-medium">{t.whatFor(open)}</span>
                <select
                  ref={question}
                  className={selectClass}
                  value={answer}
                  onChange={(e) => {
                    setError(null);
                    setAnswer(e.target.value);
                  }}
                >
                  <option value="">{t.chooseApp}</option>
                  {choices.map((app) => (
                    <option key={app.slug} value={app.slug}>
                      {app.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {error ? (
              <div className="max-w-[56ch]">
                <RowAlert>{error}</RowAlert>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={confirm}
                disabled={busy || (open.length > 0 && choices.length === 0)}
              >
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
