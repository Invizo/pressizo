"use client";

import { Button, Field, Input } from "@studio/ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { registerText, signInText } from "../../lib/sign-in-text";
import { AuthTitle } from "./auth-card";
import { CodeActions, CodeField, PasswordInput, postPublic, useResendWait } from "./parts";

export function RegisterForm() {
  const [step, setStep] = useState<"details" | "code" | "waiting">("details");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useResendWait();
  const nameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // The last step replaces the form, so focus moves to its heading, which a screen reader then reads out.
    ({ details: nameRef, code: codeRef, waiting: titleRef })[step].current?.focus();
  }, [step]);

  function begin() {
    setBusy(true);
    setError(null);
    setNotice(null);
  }

  /** Also the way to get another code: it starts the registration again with the same details. */
  async function register(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    begin();
    const result = await postPublic("/api/auth/register", { name, email, password });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    startWait();
    if (step === "code") {
      setCode("");
      setNotice(signInText.resent);
      codeRef.current?.focus();
    } else {
      setStep("code");
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    begin();
    const result = await postPublic("/api/auth/register/confirm", { email, password, code });
    if (result.ok && result.state === "joined") {
      window.location.assign("/");
      return;
    }
    setBusy(false);
    if (result.ok) {
      setPassword("");
      setStep("waiting");
      return;
    }
    setError(result.message);
    codeRef.current?.focus();
  }

  if (step === "waiting") {
    return (
      <div className="grid gap-4">
        <AuthTitle ref={titleRef}>{registerText.waitingTitle}</AuthTitle>
        <p>{registerText.waitingBody(email.trim())}</p>
      </div>
    );
  }

  if (step === "code") {
    return (
      <div className="grid gap-4">
        <AuthTitle>{registerText.title}</AuthTitle>
        <p className="text-text-2" data-testid="code-intro">
          {registerText.codeIntro(email.trim())}
        </p>
        <form onSubmit={confirm} noValidate className="grid gap-4">
          <CodeField ref={codeRef} code={code} onCode={setCode} error={error} />
          {notice ? (
            <p role="status" className="text-sm text-ok">
              {notice}
            </p>
          ) : null}
          <Button type="submit" variant="primary" disabled={busy || code.length !== 6} className="w-full">
            {busy ? signInText.codeChecking : registerText.codeSubmit}
          </Button>
        </form>
        <CodeActions
          wait={wait}
          busy={busy}
          back={registerText.changeDetails}
          onResend={() => register()}
          onBack={() => {
            setStep("details");
            setCode("");
            setError(null);
            setNotice(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <AuthTitle>{registerText.title}</AuthTitle>
      <p className="text-text-2">{registerText.intro}</p>
      <form onSubmit={register} noValidate className="grid gap-4">
        <Field id="name" label={registerText.nameLabel}>
          <Input
            ref={nameRef}
            name="name"
            autoComplete="name"
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field id="email" label={signInText.emailLabel}>
          <Input
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field id="password" label={signInText.passwordLabel} help={registerText.passwordHelp}>
          <PasswordInput
            name="password"
            autoComplete="new-password"
            required
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error ? (
          <p role="alert" className="text-sm font-medium text-crit">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={busy} className="w-full">
          {busy ? registerText.sending : registerText.submit}
        </Button>
      </form>
      <p className="border-t border-border pt-4 text-text-2">
        {registerText.haveAccount}{" "}
        <a href="/sign-in" className="inline-flex items-center touch:min-h-tap">
          {registerText.toSignIn}
        </a>
      </p>
    </div>
  );
}
