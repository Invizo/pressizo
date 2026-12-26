"use client";

import { Button, Field, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { postOwn } from "../../lib/post-own";
import { settingsText as t } from "../../lib/settings-text";
import { CodeField, PasswordInput } from "../auth/parts";

/** Sets a first password with a code from the inbox, or changes one with the present password. */
export function PasswordForm({
  csrfToken,
  email,
  hasPassword,
}: {
  csrfToken: string;
  email: string;
  hasPassword: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [byCode, setByCode] = useState(false);
  const [current, setCurrent] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (byCode) codeRef.current?.focus();
  }, [byCode]);

  async function requestCode() {
    setBusy(true);
    setError(null);
    const result = await postOwn("/api/account/password/request", csrfToken, {});
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setCode("");
    setByCode(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await postOwn(
      "/api/account/password",
      csrfToken,
      byCode ? { code, password } : { current, password },
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setByCode(false);
    setCurrent("");
    setCode("");
    setPassword("");
    toast.show({ title: t.passwordSaved, tone: "success" });
    router.refresh();
  }

  const alert = error ? (
    <p role="alert" className="text-xs font-medium text-crit">
      {error}
    </p>
  ) : null;

  if (!hasPassword && !byCode) {
    return (
      <div className="grid max-w-[40rem] justify-items-start gap-2">
        <p className="text-text-2">{t.passwordNone}</p>
        {alert}
        <Button onClick={requestCode} disabled={busy}>
          {t.emailCode}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="grid max-w-[40rem] gap-3" noValidate>
      <p role={byCode ? "status" : undefined} className="text-text-2 [overflow-wrap:anywhere]">
        {byCode ? t.passwordByCode(email) : t.passwordHas}
      </p>
      {/* Tells a password manager which account the password is for. */}
      <input type="text" name="email" autoComplete="username" value={email} readOnly hidden />
      {byCode ? (
        <CodeField ref={codeRef} code={code} onCode={setCode} />
      ) : (
        <Field id="current-password" label={t.currentPassword}>
          <PasswordInput
            name="current-password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
      )}
      <Field id="new-password" label={t.newPassword} help={t.passwordHelp}>
        <PasswordInput
          name="new-password"
          autoComplete="new-password"
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {alert}
      <p className="text-xs text-text-2">{t.passwordNote}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={busy || password === "" || (byCode ? code.length !== 6 : current === "")}
        >
          {t.savePassword}
        </Button>
        {byCode ? null : (
          <Button variant="plain" onClick={requestCode} disabled={busy}>
            {t.codeInstead}
          </Button>
        )}
      </div>
    </form>
  );
}
