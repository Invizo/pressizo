"use client";

import { Button, GitHubMark } from "@studio/ui";
import { useEffect, useId, useState } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { Alert } from "./alert";
import { send } from "./send";

/**
 * Connects GitHub while this Studio has no App yet. The App is created on the account the person is signed in with on
 * GitHub. It is public, so GitHub's next page offers that account and every organization to install it on.
 */
export function ConnectGitHub({
  csrfToken,
  webhookWillBeActive,
}: {
  csrfToken: string;
  webhookWillBeActive: boolean;
}) {
  const helpId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Back from GitHub can restore this page as it was left, with the button still busy.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  async function connect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await send("/api/github/app/create", csrfToken, { organization: null });
    const url = result.data?.url;
    const manifest = result.data?.manifest;
    if (!result.ok || typeof url !== "string" || typeof manifest !== "string") {
      setBusy(false);
      setError(result.message ?? t.failed);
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
      {error ? <Alert>{error}</Alert> : null}
      <Button
        variant="primary"
        className="min-h-9 justify-self-start px-4"
        aria-describedby={helpId}
        disabled={busy}
        onClick={connect}
      >
        <GitHubMark size={18} />
        {busy ? t.creating : t.connectGithub}
      </Button>
      <p id={helpId} className="max-w-prose text-xs text-text-2">
        {t.connectOnce}
      </p>
      {webhookWillBeActive ? null : <p className="max-w-prose text-xs text-text-2">{t.createLocalNote}</p>}
    </>
  );
}
