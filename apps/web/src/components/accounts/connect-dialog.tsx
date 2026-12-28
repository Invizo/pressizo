"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, controlClass } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import type { NetworkView } from "./accounts-manager";
import { call, leaveForSignIn } from "./api";
import { RowAlert } from "./row-alert";

/** Bluesky has no sign-in page to go to: a handle and an app password, checked here. */
function BlueskyForm({ csrfToken, onDone }: { csrfToken: string; onDone: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [password, setPassword] = useState("");

  async function check(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await call("POST", "/api/accounts/bluesky", csrfToken, { handle, appPassword: password });
    setBusy(false);
    if (!result.ok) return setError(result.message ?? t.failed);
    onDone();
    router.replace(`/accounts?pending=${String(result.data?.pending)}`);
    router.refresh();
  }

  return (
    <form onSubmit={check} className="grid gap-3" noValidate autoComplete="off">
      <Field id="bsky-handle" label={t.handleLabel} help={t.handleHelp}>
        <input
          className={controlClass}
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      <Field id="bsky-password" label={t.passwordLabel}>
        <input
          className={controlClass}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
        />
      </Field>
      {error ? <RowAlert>{error}</RowAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" type="submit" disabled={busy || !handle.trim() || !password.trim()}>
          {busy ? t.checking : t.blueskyConnect}
        </Button>
        <DialogClose asChild>
          <Button>{t.cancel}</Button>
        </DialogClose>
      </div>
    </form>
  );
}

/** What happens next and what the Studio asks for, before the browser leaves for the network. */
function BeforeLeaving({ network, csrfToken }: { network: NetworkView; csrfToken: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    const problem = await leaveForSignIn(network.id, csrfToken);
    if (problem === null) return; // The browser is leaving: the button stays busy until it has.
    setBusy(false);
    setError(problem);
  }

  return (
    <div className="grid gap-3">
      <section aria-label={t.whatNext} className="grid gap-1">
        <h3 className="text-sm font-strong">{t.whatNext}</h3>
        <ol className="m-0 grid list-decimal gap-1 pl-5" data-testid="connect-steps">
          {t.nextSteps(network.name).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </section>
      <section aria-label={t.permissionsIntro(network.name)} className="grid gap-1">
        <h3 className="text-sm font-strong">{t.permissionsIntro(network.name)}</h3>
        <ul className="m-0 grid list-disc gap-1 pl-5">
          {network.permissions.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      {error ? <RowAlert>{error}</RowAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={go} disabled={busy}>
          {busy ? t.redirecting : t.continueTo(network.name)}
        </Button>
        <DialogClose asChild>
          <Button>{t.cancel}</Button>
        </DialogClose>
      </div>
    </div>
  );
}

/** The step between "Connect" and the network's own sign-in. Opened by its button, or by the More menu of an account. */
export function ConnectDialog({
  network,
  csrfToken,
  trigger,
  open: openFromOutside,
  onOpenChange,
  onCloseAutoFocus,
}: {
  network: NetworkView;
  csrfToken: string;
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where the focus goes back to when there is no trigger. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openFromOutside ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const bluesky = network.id === "bluesky";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent
        title={t.connectButton(network.name)}
        description={bluesky ? t.blueskyIntro : t.connectIntro}
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        {bluesky ? (
          <BlueskyForm csrfToken={csrfToken} onDone={() => setOpen(false)} />
        ) : (
          <BeforeLeaving network={network} csrfToken={csrfToken} />
        )}
      </DialogContent>
    </Dialog>
  );
}
