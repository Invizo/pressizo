"use client";

import { Button, Field, Input } from "@studio/ui";
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { inviteText } from "../../lib/invite-text";

const RESEND_SECONDS = 30;

async function post(path: string, body: unknown): Promise<{ ok: boolean; message?: string; gone?: boolean }> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    if (res.ok) return { ok: true };
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    return {
      ok: false,
      gone: res.status === 410,
      message: data.message ?? (res.status >= 500 ? inviteText.serverError : inviteText.networkError),
    };
  } catch {
    return { ok: false, message: inviteText.networkError };
  }
}

export function InviteForm({ token, email }: { token: string; email: string }) {
  const [step, setStep] = useState<"send" | "code">("send");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  async function requestCode(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await post("/api/invite/request-code", { token });
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? inviteText.serverError);
      // The link stopped working while the page was open: show the server's words on a fresh load.
      if (result.gone) setTimeout(() => window.location.reload(), 1500);
      return;
    }
    setWait(RESEND_SECONDS);
    if (step === "code") {
      setCode("");
      setNotice(inviteText.resent);
      codeRef.current?.focus();
    } else {
      setStep("code");
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await post("/api/invite/accept", { token, code });
    if (result.ok) {
      window.location.assign("/");
      return;
    }
    setBusy(false);
    setError(result.message ?? inviteText.serverError);
    if (result.gone) setTimeout(() => window.location.reload(), 1500);
    else codeRef.current?.focus();
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (pasted) {
      event.preventDefault();
      setCode(pasted);
    }
  }

  if (step === "send") {
    return (
      <form onSubmit={requestCode} className="grid gap-4">
        <p className="text-text-2">{inviteText.sendIntro(email)}</p>
        {error ? (
          <p role="alert" className="text-sm text-crit">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={busy} className="w-full">
          {busy ? inviteText.sending : inviteText.send}
        </Button>
      </form>
    );
  }

  return (
    <div className="grid gap-4">
      <p className="text-text-2" data-testid="invite-code-intro">
        {inviteText.codeIntro(email)}
      </p>
      <form onSubmit={submitCode} noValidate className="grid gap-4">
        <Field id="code" label={inviteText.codeLabel} help={inviteText.codeHelp} error={error}>
          <Input
            ref={codeRef}
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]*"
            required
            value={code}
            onPaste={onPaste}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className="text-center font-mono text-md tracking-[0.3em]"
          />
        </Field>
        {notice ? (
          <p role="status" className="text-sm text-ok">
            {notice}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={busy || code.length !== 6} className="w-full">
          {busy ? inviteText.joining : inviteText.join}
        </Button>
      </form>
      <div>
        <Button onClick={() => requestCode()} disabled={busy || wait > 0}>
          {wait > 0 ? inviteText.resendIn(wait) : inviteText.resend}
        </Button>
      </div>
    </div>
  );
}
