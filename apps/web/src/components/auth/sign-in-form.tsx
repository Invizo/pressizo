"use client";

import { Button, buttonClasses, Field, Input } from "@studio/ui";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { safeReturnPath, signInAddress } from "../../lib/return-path";
import { signInText } from "../../lib/sign-in-text";
import { CodeActions, CodeField, PasswordInput, postPublic, useResendWait } from "./parts";

type Problem = { at: "email" | "password" | "code"; message: string };

const never = () => () => {};
const browserOrigin = () => window.location.origin;

type Props = {
  /** A path the page has already checked (lib/return-path.ts); it is checked again before it is opened. */
  returnTo?: string;
  /** APP_URL. The server refuses a sign-in from any other address, so a page opened elsewhere leads there. */
  studioAddress: string;
};

export function SignInForm({ returnTo = "/", studioAddress }: Props) {
  const here = useSyncExternalStore(never, browserOrigin, () => null);
  const studio = new URL(studioAddress);
  if (here === null || here === studio.origin) return <SignInSteps returnTo={returnTo} />;
  return (
    <div className="grid gap-4" data-testid="other-address">
      <p className="text-text-2 [overflow-wrap:anywhere]">
        {signInText.elsewhere(new URL(here).host, studio.host)}
      </p>
      <a href={`${studio.origin}${signInAddress(returnTo)}`} className={buttonClasses("primary", "w-full")}>
        {signInText.elsewhereLink(studio.host)}
      </a>
    </div>
  );
}

function SignInSteps({ returnTo }: { returnTo: string }) {
  const [step, setStep] = useState<"start" | "code">("start");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<"password" | "code" | null>(null);
  const [wait, startWait] = useResendWait();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (step === "code" ? codeRef : emailRef).current?.focus();
  }, [step]);

  const messageAt = (at: Problem["at"]) => (problem?.at === at ? problem.message : null);
  function begin(what: "password" | "code") {
    setBusy(what);
    setProblem(null);
    setNotice(null);
  }

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (password === "") {
      setProblem({ at: "password", message: signInText.passwordNeeded });
      passwordRef.current?.focus();
      return;
    }
    begin("password");
    const result = await postPublic("/api/auth/sign-in", { email, password });
    if (result.ok) {
      window.location.assign(safeReturnPath(returnTo));
      return;
    }
    setBusy(null);
    const at = result.error === "invalid" ? "email" : "password";
    setProblem({ at, message: result.message });
    (at === "email" ? emailRef : passwordRef).current?.focus();
  }

  async function requestCode() {
    if (busy) return;
    begin("code");
    const result = await postPublic("/api/auth/request-code", { email });
    setBusy(null);
    if (!result.ok) {
      setProblem({ at: step === "code" ? "code" : "email", message: result.message });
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

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    begin("code");
    const result = await postPublic("/api/auth/verify-code", { email, code });
    if (result.ok) {
      window.location.assign(safeReturnPath(returnTo));
      return;
    }
    setBusy(null);
    setProblem({ at: "code", message: result.message });
    codeRef.current?.focus();
  }

  if (step === "start") {
    return (
      <div className="grid gap-4">
        <form onSubmit={signIn} noValidate className="grid gap-4">
          <Field id="email" label={signInText.emailLabel} error={messageAt("email")}>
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
          <Field id="password" label={signInText.passwordLabel} error={messageAt("password")}>
            <PasswordInput
              ref={passwordRef}
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="primary" disabled={busy !== null} className="w-full">
            {busy === "password" ? signInText.passwordChecking : signInText.passwordSubmit}
          </Button>
          <a
            href="/forgot-password"
            className="inline-flex items-center justify-self-start text-sm touch:min-h-tap"
          >
            {signInText.forgot}
          </a>
        </form>
        <div className="grid gap-2 border-t border-border pt-4">
          <p className="text-text-2">{signInText.orCode}</p>
          <Button onClick={requestCode} disabled={busy !== null || email.trim() === ""} className="w-full">
            {busy === "code" ? signInText.emailSending : signInText.emailSubmit}
          </Button>
        </div>
        <p className="border-t border-border pt-4 text-text-2">
          {signInText.noAccount}{" "}
          <a href="/register" className="inline-flex items-center touch:min-h-tap">
            {signInText.toRegister}
          </a>
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <p className="text-text-2" data-testid="code-intro">
        {signInText.codeIntro(email.trim())}
      </p>
      <form onSubmit={submitCode} noValidate className="grid gap-4">
        <CodeField ref={codeRef} code={code} onCode={setCode} error={messageAt("code")} />
        {notice ? (
          <p role="status" className="text-sm text-ok">
            {notice}
          </p>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          disabled={busy !== null || code.length !== 6}
          className="w-full"
        >
          {busy ? signInText.codeChecking : signInText.codeSubmit}
        </Button>
      </form>
      <CodeActions
        wait={wait}
        busy={busy !== null}
        back={signInText.changeEmail}
        onResend={requestCode}
        onBack={() => {
          setStep("start");
          setCode("");
          setProblem(null);
          setNotice(null);
        }}
      />
    </div>
  );
}
