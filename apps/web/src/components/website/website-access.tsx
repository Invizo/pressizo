"use client";

import { Badge, Button, buttonClasses, cn, useToast } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { websiteText as t } from "../../lib/website-text";
import { send } from "../tools/api";
import { EndAccess } from "../tools/end-access";
import type { AppOption } from "../tools/tokens";
import { CreateKey } from "./create-key";

/** One key, with its dates already written in the workspace time zone. */
export type KeyRow = {
  id: string;
  name: string;
  appName: string;
  lastFour: string;
  /** Null while it has not been used. */
  lastUsed: string | null;
  answered: number;
  refused: number;
  refusedLastHour: number;
  /** Refused so often in the last hour that an Owner should look. */
  busy: boolean;
  perMinute: number;
  /** null for a key without a last day. */
  ends: string | null;
  expired: boolean;
};

const card = "grid gap-4 rounded-lg bg-surface p-4 shadow-card desktop:p-5";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-0.5">
      <dt className="text-xs text-text-2">{label}</dt>
      <dd className="m-0 tabular-nums">{children}</dd>
    </div>
  );
}

/** For whoever may not manage keys: whether a website is connected, and nothing about single keys. */
export function WebsiteForMembers({ connected, only }: { connected: boolean; only: string | null }) {
  return (
    <section className={card}>
      <div className="grid gap-1">
        <h2 className="text-md font-strong [overflow-wrap:anywhere]">
          {t.memberTitle(connected, only ?? undefined)}
        </h2>
        <p className="max-w-[70ch] text-text-2">{t.memberBody}</p>
      </div>
    </section>
  );
}

/** For Owners: the state of website access, every key with its use, and what can be done about it. */
export function WebsiteAccess({
  rows,
  paused,
  apps,
  only,
  timeZone,
  httpsNeeded,
  csrfToken,
}: {
  rows: readonly KeyRow[];
  paused: boolean;
  /** The apps that can have a key: those whose Blog is on. With one website chosen, it alone or nothing. */
  apps: readonly AppOption[];
  /** The name of the website that is chosen, or null for all of them. */
  only: string | null;
  timeZone: string;
  /** Why no key can be made at this address, or null. */
  httpsNeeded: string | null;
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const toHeading = () => heading.current?.focus();

  async function change(method: "PUT" | "DELETE", path: string, done: string, body?: unknown) {
    setBusy(true);
    const result = await send(method, path, csrfToken, body);
    setBusy(false);
    toast.show(result.ok ? { title: done, tone: "success" } : { title: result.message, tone: "error" });
    if (result.ok) router.refresh();
    return result.ok;
  }
  const pause = (value: boolean) =>
    change("PUT", "/api/website-keys/pause", value ? t.pausedToast : t.resumedToast, { paused: value });

  const working = rows.filter((r) => !r.expired).length;
  const hot = rows.filter((r) => r.busy);
  const state = paused ? "paused" : hot.length > 0 ? "busy" : rows.length === 0 ? "empty" : "live";
  const siteFirst = !httpsNeeded && apps.length === 0;
  const siteFirstTitle = only ? t.blogOffTitle(only) : t.siteFirstTitle;
  const siteFirstBody = only ? t.blogOffBody : t.siteFirstBody;
  const pauseWord = only ? t.pauseAll : t.pause;
  const createButton = httpsNeeded ? null : siteFirst ? (
    <Link href="/integrations#apps-heading" className={buttonClasses("primary", "min-h-9 px-4")}>
      {t.toIntegrations}
    </Link>
  ) : (
    <Button variant="primary" className="min-h-9 px-4" onClick={() => setCreating(true)}>
      {t.create}
    </Button>
  );

  return (
    <section aria-labelledby="website-access" className={card} data-state={state}>
      <div
        className={cn(
          "flex flex-wrap items-start gap-x-6 gap-y-3",
          state === "busy" && "rounded-md bg-warn-bg p-4 text-warn",
          state === "paused" && "rounded-md bg-crit-bg p-4 text-crit",
        )}
      >
        <div className="grid min-w-0 flex-1 basis-72 gap-1">
          <h2
            ref={heading}
            tabIndex={-1}
            id="website-access"
            className="font-display text-lg font-strong tracking-tight outline-none [overflow-wrap:anywhere]"
          >
            {
              {
                paused: t.pausedTitle,
                busy: t.busyTitle,
                empty: siteFirst ? siteFirstTitle : t.emptyTitle,
                live: t.statusTitle(working),
              }[state]
            }
          </h2>
          {hot.length > 0 ? (
            <ul className="m-0 grid list-none gap-0.5 p-0 [overflow-wrap:anywhere]">
              {hot.map((r) => (
                <li key={r.id}>{t.busyKey(r.name, r.refusedLastHour)}</li>
              ))}
            </ul>
          ) : null}
          <p className={cn("max-w-[70ch]", (state === "empty" || state === "live") && "text-text-2")}>
            {
              {
                paused: t.pausedBody,
                busy: t.busyBody,
                empty: siteFirst ? siteFirstBody : t.emptyBody,
                live: working === 0 ? t.statusEnded : t.statusBody,
              }[state]
            }
          </p>
        </div>
        {paused ? (
          <Button
            variant="primary"
            className="min-h-9 px-4"
            disabled={busy}
            onClick={async () => {
              if (await pause(false)) toHeading();
            }}
          >
            {busy ? t.resuming : t.resume}
          </Button>
        ) : rows.length > 0 ? (
          <EndAccess
            words={{
              button: pauseWord,
              label: pauseWord,
              title: t.pauseTitle,
              body: t.pauseBody,
              confirm: pauseWord,
              busy: t.pausing,
            }}
            disabled={busy}
            onEnd={() => pause(true)}
            onEnded={toHeading}
          />
        ) : null}
      </div>

      {rows.length > 0 ? (
        <ul aria-label={t.keysLabel} className="m-0 grid list-none divide-y divide-border p-0">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0">
              <div className="grid min-w-0 flex-1 basis-52 gap-0.5">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium [overflow-wrap:anywhere]">{r.name}</span>
                  {r.expired ? <Badge tone="warn">{t.ended}</Badge> : null}
                </p>
                <p className="text-xs text-text-2 [overflow-wrap:anywhere]">
                  {t.keyOf(r.appName, r.lastFour)}
                </p>
              </div>
              <dl className="m-0 grid flex-[3] basis-72 grid-cols-2 gap-x-4 gap-y-3 desktop:grid-cols-[1.1fr_1.3fr_.8fr_.9fr]">
                <Fact label={t.lastUsed}>{r.lastUsed ?? t.never}</Fact>
                <Fact label={t.lastDay}>
                  <span className={cn(r.busy && "font-medium text-warn")}>
                    {r.answered + r.refused === 0 ? t.noRequests : t.counted(r.answered, r.refused)}
                  </span>
                </Fact>
                <Fact label={t.limit}>{t.perMinute(r.perMinute)}</Fact>
                <Fact label={t.ends}>{r.ends ?? t.neverEnds}</Fact>
              </dl>
              <EndAccess
                words={{
                  button: t.endKey,
                  label: t.endLabel(r.name),
                  title: t.endTitle(r.name),
                  body: t.endBody,
                  confirm: t.endKey,
                  busy: t.ending,
                }}
                disabled={busy}
                onEnd={() => change("DELETE", `/api/website-keys/${r.id}`, t.endedToast(r.name))}
                onEnded={toHeading}
              />
            </li>
          ))}
        </ul>
      ) : null}

      <div
        className={cn("flex flex-wrap items-center gap-3", rows.length > 0 && "border-t border-border pt-4")}
      >
        {createButton}
        {httpsNeeded ? (
          <div className="grid gap-1 rounded-md bg-warn-bg p-3 text-warn">
            <h3 className="font-strong">{t.httpsTitle}</h3>
            <p className="max-w-[70ch]">{httpsNeeded}</p>
          </div>
        ) : siteFirst && state !== "empty" ? (
          <p className="max-w-[70ch] text-text-2">{siteFirstBody}</p>
        ) : null}
      </div>
      <CreateKey
        open={creating}
        onOpenChange={setCreating}
        onClosed={toHeading}
        apps={apps}
        timeZone={timeZone}
        csrfToken={csrfToken}
      />
    </section>
  );
}
