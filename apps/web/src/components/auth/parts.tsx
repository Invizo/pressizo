"use client";

import { Button, Field, Input } from "@studio/ui";
import { useEffect, useState, type ComponentProps, type Ref } from "react";
import { signInText } from "../../lib/sign-in-text";

/** Pieces shared by the sign-in, registration and password forms. */

const RESEND_SECONDS = 30;

export type Answer = { ok: boolean; status: number; error?: string; message: string; state?: string };

/** Posts to a route that works without a session. A failure always has words to show. */
export async function postPublic(path: string, body: unknown): Promise<Answer> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as Partial<Answer>;
    return {
      ok: res.ok,
      status: res.status,
      error: data.error,
      state: data.state,
      message: data.message ?? signInText.serverError,
    };
  } catch {
    return { ok: false, status: 0, message: signInText.networkError };
  }
}

/** A password box with a button that shows what was typed. Works as the one control inside a Field. */
export function PasswordInput({
  ref,
  ...props
}: Omit<ComponentProps<"input">, "type" | "className"> & { ref?: Ref<HTMLInputElement> }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="flex gap-2">
      <Input
        ref={ref}
        type={shown ? "text" : "password"}
        spellCheck={false}
        autoCapitalize="none"
        {...props}
      />
      <Button aria-pressed={shown} onClick={() => setShown(!shown)} className="shrink-0">
        {shown ? signInText.hidePassword : signInText.showPassword}
        <span className="sr-only"> {signInText.passwordWord}</span>
      </Button>
    </div>
  );
}

/** The box for a 6-digit code. Anything that is not a digit is dropped, also from what is pasted. */
export function CodeField({
  ref,
  code,
  onCode,
  error,
}: {
  ref?: Ref<HTMLInputElement>;
  code: string;
  onCode: (code: string) => void;
  error?: string | null;
}) {
  const digits = (text: string) => text.replace(/\D/g, "").slice(0, 6);
  return (
    <Field id="code" label={signInText.codeLabel} help={signInText.codeHelp} error={error}>
      <Input
        ref={ref}
        name="code"
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9]*"
        required
        value={code}
        onPaste={(event) => {
          const pasted = digits(event.clipboardData.getData("text"));
          if (!pasted) return;
          event.preventDefault();
          onCode(pasted);
        }}
        onChange={(event) => onCode(digits(event.target.value))}
        className="text-center font-mono text-md tracking-[0.3em]"
      />
    </Field>
  );
}

/** Seconds until another code may be asked for, and the call that starts them again. */
export function useResendWait(): [number, () => void] {
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  return [wait, () => setWait(RESEND_SECONDS)];
}

/** Under a code box: ask for another code, or go back to what was typed before. */
export function CodeActions({
  wait,
  busy,
  back,
  onResend,
  onBack,
}: {
  wait: number;
  busy: boolean;
  back: string;
  onResend: () => void;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button onClick={onResend} disabled={busy || wait > 0}>
        {wait > 0 ? signInText.resendIn(wait) : signInText.resend}
      </Button>
      <Button variant="plain" onClick={onBack}>
        {back}
      </Button>
    </div>
  );
}
