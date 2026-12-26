"use client";

import { Button, CheckIcon, CloseIcon, cn, Field, Input } from "@studio/ui";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { Choice, Choices } from "../forms/choice";
import { Alert } from "./alert";
import { send } from "./send";

export function CreateApp({ csrfToken }: { csrfToken: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inOrganization, setInOrganization] = useState(true);
  const [organization, setOrganization] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);

  // Back from GitHub can restore this page as it was left, with the button still busy.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  function choose(organizationOwns: boolean) {
    setInOrganization(organizationOwns);
    setNameError(null);
    setError(null);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNameError(null);
    const result = await send("/api/github/app/create", csrfToken, {
      organization: inOrganization ? organization : null,
    });
    const url = result.data?.url;
    const manifest = result.data?.manifest;
    if (!result.ok || typeof url !== "string" || typeof manifest !== "string") {
      setBusy(false);
      if (result.data?.error === "organization") {
        setNameError(result.message ?? t.failed);
        nameField.current?.focus();
      } else setError(result.message ?? t.failed);
      return;
    }
    // GitHub takes the manifest as a form post from the browser, then sends the person back with a code.
    const form = document.createElement("form");
    form.method = "post";
    form.action = url;
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = "manifest";
    field.value = manifest;
    form.append(field);
    document.body.append(form);
    form.submit();
  }

  return (
    <form onSubmit={create} className="grid gap-4" noValidate>
      <div className="grid gap-1">
        <h3 className="font-display text-md font-strong">{t.createTitle}</h3>
        <p className="max-w-[62ch] text-text-2">{t.createBody}</p>
      </div>
      {error ? <Alert>{error}</Alert> : null}
      <div className="grid max-w-[62ch] gap-3">
        <Choices legend={<span className="font-strong">{t.createOwnerLegend}</span>}>
          <Choice
            name="gh-owner"
            checked={inOrganization}
            disabled={busy}
            onChange={() => choose(true)}
            label={t.createOwnerOrg}
            help={t.createOwnerOrgHelp}
          />
          <Choice
            name="gh-owner"
            checked={!inOrganization}
            disabled={busy}
            onChange={() => choose(false)}
            label={t.createOwnerSelf}
            help={t.createOwnerSelfHelp}
          />
        </Choices>
        {inOrganization ? (
          <div className="max-w-[36ch]">
            <Field id="gh-org" label={t.createOrgLabel} help={t.createOrgHelp} error={nameError ?? undefined}>
              <Input
                ref={nameField}
                value={organization}
                readOnly={busy}
                onChange={(event) => {
                  setOrganization(event.target.value);
                  setNameError(null);
                }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </Field>
          </div>
        ) : null}
        <p className="text-xs text-text-2">{t.createOwnership}</p>
      </div>
      <div className="grid justify-items-start gap-2">
        <Button variant="primary" type="submit" disabled={busy} className="min-h-9 px-4">
          {busy ? t.creating : t.createApp}
        </Button>
        <p className="max-w-[62ch] text-xs text-text-2">{t.createFirstTime}</p>
      </div>
    </form>
  );
}

function Power({ allowed, title, children }: { allowed: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span
        aria-hidden="true"
        className={cn(
          "mt-px grid size-5 flex-none place-items-center rounded-full",
          allowed ? "bg-ok-bg text-ok" : "bg-neutral-bg text-text",
        )}
      >
        {allowed ? <CheckIcon size={14} /> : <CloseIcon size={12} />}
      </span>
      <span className="grid gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-xs text-text-2">{children}</span>
      </span>
    </li>
  );
}

/** What the person is about to agree to on GitHub, before they go there. Matches buildManifest(). */
export function AppPowers({ webhookWillBeActive }: { webhookWillBeActive: boolean }) {
  return (
    <div className="grid content-start gap-3">
      <h3 className="font-strong">{t.powersTitle}</h3>
      <ul className="m-0 grid list-none gap-3 p-0">
        <Power allowed title={t.powerFiles}>
          {t.powerFilesHelp}
        </Power>
        <Power allowed={webhookWillBeActive} title={webhookWillBeActive ? t.powerPushes : t.powerPushesOff}>
          {webhookWillBeActive ? t.powerPushesHelp : t.createLocalNote}
        </Power>
        <Power allowed={false} title={t.powerNothing}>
          {t.powerNothingHelp}
        </Power>
      </ul>
    </div>
  );
}
