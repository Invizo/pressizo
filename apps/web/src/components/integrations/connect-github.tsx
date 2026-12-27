"use client";

import { Button, Dialog, DialogClose, DialogContent, Field, GitHubMark, Input } from "@studio/ui";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { Alert } from "./alert";
import { send } from "./send";

const answer =
  "grid min-h-tap w-full gap-0.5 rounded-md bg-surface px-3 py-2.5 text-left shadow-control " +
  "transition-colors duration-(--motion-fast) hover:bg-hover active:bg-pressed motion-reduce:transition-none " +
  "aria-expanded:bg-pressed disabled:cursor-not-allowed disabled:bg-pressed disabled:text-text-2 disabled:shadow-none";

/**
 * Connects GitHub while this Studio has no App yet. GitHub creates one on an account that has to be named before
 * GitHub is opened, and tells nobody a person's organizations without an App. So the window asks.
 */
export function ConnectGitHub({
  csrfToken,
  webhookWillBeActive,
}: {
  csrfToken: string;
  webhookWillBeActive: boolean;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [inOrganization, setInOrganization] = useState(false);
  const [organization, setOrganization] = useState("");
  const [busy, setBusy] = useState<"self" | "organization" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  /** Counts the times the window was closed: an answer that arrives afterwards opens nothing. */
  const closings = useRef(0);

  // Back from GitHub can restore this page as it was left, with the button still busy.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  useEffect(() => {
    if (inOrganization) nameField.current?.focus();
  }, [inOrganization]);

  function change(next: boolean) {
    setOpen(next);
    if (next) return;
    closings.current += 1;
    setInOrganization(false);
    setOrganization("");
    setBusy(null);
    setError(null);
    setNameError(null);
  }

  async function connect(owner: "self" | "organization") {
    if (busy) return;
    const closed = closings.current;
    setBusy(owner);
    setError(null);
    setNameError(null);
    const result = await send("/api/github/app/create", csrfToken, {
      organization: owner === "organization" ? organization : null,
    });
    if (closed !== closings.current) return;
    const url = result.data?.url;
    const manifest = result.data?.manifest;
    if (!result.ok || typeof url !== "string" || typeof manifest !== "string") {
      setBusy(null);
      if (owner === "organization" && result.data?.error === "organization") {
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
    <>
      <Button
        variant="primary"
        className="min-h-9 justify-self-start px-4"
        aria-haspopup="dialog"
        onClick={() => change(true)}
      >
        <GitHubMark size={18} />
        {t.connectGithub}
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent
          title={t.connectTitle}
          footer={
            <>
              <DialogClose asChild>
                <Button>{t.cancel}</Button>
              </DialogClose>
              {inOrganization ? (
                <Button variant="primary" type="submit" form={formId} disabled={busy !== null}>
                  {busy === "organization" ? t.creating : t.connectContinue}
                </Button>
              ) : null}
            </>
          }
        >
          {error ? <Alert>{error}</Alert> : null}
          <button type="button" className={answer} disabled={busy !== null} onClick={() => connect("self")}>
            <span className="font-medium">{busy === "self" ? t.creating : t.connectSelf}</span>
            <span className="text-xs text-text-2">{t.connectSelfHelp}</span>
          </button>
          <button
            type="button"
            className={answer}
            disabled={busy !== null}
            aria-expanded={inOrganization}
            onClick={() => {
              setError(null);
              setInOrganization(true);
              nameField.current?.focus();
            }}
          >
            <span className="font-medium">{t.connectOrg}</span>
            <span className="text-xs text-text-2">{t.connectOrgHelp}</span>
          </button>
          {inOrganization ? (
            <form
              id={formId}
              noValidate
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                void connect("organization");
              }}
            >
              <Field
                id="gh-org"
                label={t.createOrgLabel}
                help={t.createOrgHelp}
                error={nameError ?? undefined}
              >
                <Input
                  ref={nameField}
                  value={organization}
                  readOnly={busy !== null}
                  onChange={(event) => {
                    setOrganization(event.target.value);
                    setNameError(null);
                  }}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </Field>
            </form>
          ) : null}
          <div className="grid gap-2 border-t border-border pt-3 text-xs text-text-2">
            <p>{t.connectOnce}</p>
            <p>{t.connectPowers}</p>
            {webhookWillBeActive ? null : <p>{t.createLocalNote}</p>}
            <p>{t.connectLater}</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
