"use client";

import { Button, Field, Input, buttonClasses } from "@studio/ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { registerText, resetText, signInText } from "../../lib/sign-in-text";
import { AuthTitle } from "./auth-card";
import { CodeActions, CodeField, PasswordInput, postPublic, useResendWait } from "./parts";

export function ForgotPasswordForm() {
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useResendWait();
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // The last step replaces the form, so focus moves to its heading, which a screen reader then reads out.
    ({ email: emailRef, code: codeRef, done: titleRef })[step].current?.focus();
  }, [step]);

  function begin() {
    setBusy(true);
    setError(null);
    setNotice(null);
  }

  async function requestCode(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    begin();
    const result = await postPublic("/api/auth/password/request", { email });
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

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    begin();
    const result = await postPublic("/api/auth/password/reset", { email, code, password });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setPassword("");
    setStep("done");
  }

  if (step === "done") {
    return (
      <div className="grid gap-4">
        <AuthTitle ref={titleRef}>{resetText.doneTitle}</AuthTitle>
        <p>{resetText.doneBody}</p>
        <a href="/sign-in" className={buttonClasses("primary", "w-full")}>
          {registerText.toSignIn}
        </a>
      </div>
    );
  }

  const alert = error ? (
    <p role="alert" className="text-sm font-medium text-crit">
      {error}
    </p>
  ) : null;

  if (step === "code") {
    return (
      <div className="grid gap-4">
        <AuthTitle>{resetText.title}</AuthTitle>
        <p className="text-text-2" data-testid="code-intro">
          {resetText.codeIntro(email.trim())}
        </p>
        <form onSubmit={save} noValidate className="grid gap-4">
          {/* Tells a password manager which account the new password is for. */}
          <input type="text" name="email" autoComplete="username" value={email} readOnly hidden />
          <CodeField ref={codeRef} code={code} onCode={setCode} />
          <Field id="password" label={resetText.newPassword} help={registerText.passwordHelp}>
            <PasswordInput
              name="password"
              autoComplete="new-password"
              required
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          {alert}
          {notice ? (
            <p role="status" className="text-sm text-ok">
              {notice}
            </p>
          ) : null}
          <p className="text-text-2">{resetText.signedOutNote}</p>
          <Button type="submit" variant="primary" disabled={busy || code.length !== 6} className="w-full">
            {busy ? resetText.saving : resetText.submit}
          </Button>
        </form>
        <CodeActions
          wait={wait}
          busy={busy}
          back={signInText.changeEmail}
          onResend={() => requestCode()}
          onBack={() => {
            setStep("email");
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
      <AuthTitle>{resetText.title}</AuthTitle>
      <p className="text-text-2">{resetText.intro}</p>
      <form onSubmit={requestCode} noValidate className="grid gap-4">
        <Field id="email" label={signInText.emailLabel} error={error}>
          <Input
            ref={emailRef}
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" disabled={busy || email.trim() === ""} className="w-full">
          {busy ? signInText.emailSending : signInText.emailSubmit}
        </Button>
      </form>
      <a href="/sign-in" className="inline-flex items-center justify-self-start text-sm touch:min-h-tap">
        {resetText.backToSignIn}
      </a>
    </div>
  );
}
