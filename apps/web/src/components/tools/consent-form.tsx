"use client";

import type { RequestView } from "@studio/core/tools/oauth/authorize";
import { SCOPE_TEXT, type ToolScope } from "@studio/core/tools/scopes";
import { Button } from "@studio/ui";
import { useId, useState, type FormEvent } from "react";
import { consentText as t, siteText, targetText } from "../../lib/consent-text";

export type ConsentFormProps = {
  /** The tool's request exactly as it came; the server reads it again when the answer is sent. */
  query: string;
  view: RequestView;
  account: { name: string; email: string };
  /** The workspace's limits at this moment, so nobody allows something and wonders why it does nothing. */
  limits: { readOnly: boolean; publishing: boolean };
  csrfToken: string;
  /** Opens the tool's address. Tests pass their own. */
  open?: (address: string) => void;
};

const openInBrowser = (address: string) => window.location.assign(address);

export function ConsentForm({
  query,
  view,
  account,
  limits,
  csrfToken,
  open = openInBrowser,
}: ConsentFormProps) {
  const id = useId();
  // Publishing is never chosen for the member. Docs are when they are part of the connection: whoever made it chose
  // them there. A tool without a connection only claims to need them.
  const [chosen, setChosen] = useState<ToolScope[]>(
    view.scopes.filter((s) => s === "read" || s === "write" || (s === "docs" && view.connection !== null)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function answer(allow: boolean) {
    if (busy) return;
    if (allow && chosen.length === 0) {
      setError(t.chooseOne);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/oauth/consent", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ query, allow, scopes: allow ? chosen : [] }),
        credentials: "same-origin",
      });
      const body = (await res.json().catch(() => ({}))) as { location?: string; message?: string };
      if (res.ok && body.location) {
        setDone(allow ? t.allowed(view.name) : t.denied(view.name));
        open(body.location);
        return;
      }
      setError(body.message ?? t.failed);
    } catch {
      setError(t.failed);
    }
    setBusy(false);
  }

  if (done)
    return (
      <p role="status" className="[overflow-wrap:anywhere]">
        {done}
      </p>
    );

  const noteFor = (scope: ToolScope): string | null => {
    if (scope === "read" || scope === "docs") return null;
    if (limits.readOnly) return t.readOnlyNow;
    return scope === "publish" && !limits.publishing ? t.publishingOffNow : null;
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void answer(true);
      }}
    >
      <p className="text-text-2">{t.intro}</p>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 [overflow-wrap:anywhere]">
        <dt className="text-text-2">{t.site}</dt>
        <dd>{siteText(view.site)}</dd>
        <dt className="text-text-2">{t.target}</dt>
        <dd>{targetText(view.target)}</dd>
        <dt className="text-text-2">{t.account}</dt>
        <dd>
          {account.name ? <span className="block">{account.name}</span> : null}
          <span className="block">{account.email}</span>
        </dd>
        {view.connection ? (
          <>
            <dt className="text-text-2">{t.connection}</dt>
            <dd>
              <span className="block">{view.connection.name}</span>
              {view.connection.apps ? (
                <span className="block text-text-2">{t.connectionApps(view.connection.apps)}</span>
              ) : null}
            </dd>
          </>
        ) : null}
      </dl>
      <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
        <legend className="p-0 pb-1 text-md font-strong">{t.scopes}</legend>
        <ul className="m-0 list-none divide-y divide-border rounded-md border border-border p-0">
          {view.scopes.map((scope) => {
            const note = noteFor(scope);
            return (
              <li key={scope}>
                <label
                  htmlFor={`${id}-${scope}`}
                  className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-hover touch:min-h-tap"
                >
                  <input
                    id={`${id}-${scope}`}
                    type="checkbox"
                    className="mt-0.5 size-4 flex-none cursor-pointer touch:size-5"
                    checked={chosen.includes(scope)}
                    disabled={busy}
                    aria-describedby={`${id}-${scope}-about`}
                    onChange={(e) =>
                      setChosen((now) =>
                        view.scopes.filter((s) => (s === scope ? e.target.checked : now.includes(s))),
                      )
                    }
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{SCOPE_TEXT[scope].label}</span>
                    <span id={`${id}-${scope}-about`} className="block text-xs text-text-2">
                      <span className="block">{SCOPE_TEXT[scope].description}</span>
                      {scope === "publish" ? <span className="block pt-1">{t.publishAdvice}</span> : null}
                      {note ? <span className="block pt-1 font-medium text-text">{note}</span> : null}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <p className="text-xs text-text-2">{t.limits}</p>
      {error ? (
        <p role="alert" className="font-medium text-crit">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {t.allow}
        </Button>
        <Button disabled={busy} onClick={() => void answer(false)}>
          {t.deny}
        </Button>
      </div>
    </form>
  );
}
