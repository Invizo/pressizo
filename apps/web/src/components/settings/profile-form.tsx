"use client";

import { Button, Field, Input, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { settingsText as t } from "../../lib/settings-text";

type Kind = "name" | "request" | "confirm" | "cancel";

const PATHS: Record<Kind, string> = {
  name: "/api/account/profile",
  request: "/api/account/email",
  confirm: "/api/account/email/confirm",
  cancel: "/api/account/email/cancel",
};

export type ProfileFormProps = {
  csrfToken: string;
  name: string;
  /** The new address a code from this session is waiting for, or null. */
  pending: string | null;
  /** Stands between the name and the address. */
  children?: ReactNode;
};

/** The member's own name, and their address, which changes only after a code mailed to the new one. */
export function ProfileForm({ csrfToken, name, pending: waiting, children }: ProfileFormProps) {
  const router = useRouter();
  const toast = useToast();
  const [ownName, setOwnName] = useState(name);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(waiting);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Kind, string>>>({});

  async function send(kind: Kind, body: unknown): Promise<Record<string, string> | null> {
    setBusy(kind);
    setErrors({});
    try {
      const res = await fetch(PATHS[kind], {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, string>;
      if (res.ok) return data;
      setErrors({ [kind]: data.message ?? t.noNetwork });
    } catch {
      setErrors({ [kind]: t.noNetwork });
    } finally {
      setBusy(null);
    }
    return null;
  }

  const submit = (run: () => Promise<void>) => (event: React.FormEvent) => {
    event.preventDefault();
    void run();
  };

  async function saveName() {
    const data = await send("name", { name: ownName });
    if (!data) return;
    setOwnName(data.name ?? "");
    toast.show({ title: t.nameSaved, tone: "success" });
    router.refresh();
  }

  async function requestCode() {
    const data = await send("request", { email });
    if (data) setPending(data.pending ?? null);
  }

  async function confirm() {
    if (!(await send("confirm", { code }))) return;
    setPending(null);
    setEmail("");
    setCode("");
    toast.show({ title: t.emailChanged, tone: "success" });
    router.refresh();
  }

  async function cancel() {
    if (!(await send("cancel", {}))) return;
    setPending(null);
    setCode("");
  }

  return (
    <div className="grid max-w-[40rem] gap-4">
      <form onSubmit={submit(saveName)} className="grid gap-2" noValidate>
        <Field id="profile-name" label={t.nameLabel} help={t.nameHelp(80)} error={errors.name}>
          <Input autoComplete="name" value={ownName} onChange={(e) => setOwnName(e.target.value)} />
        </Field>
        <div>
          <Button type="submit" variant="primary" disabled={busy !== null || ownName.trim() === name}>
            {t.saveName}
          </Button>
        </div>
      </form>
      {children}
      {pending ? (
        <form onSubmit={submit(confirm)} className="grid gap-2" noValidate>
          <p role="status" className="text-sm [overflow-wrap:anywhere]">
            {t.codeSent(pending)}
          </p>
          <Field id="profile-code" label={t.codeLabel} error={errors.confirm ?? errors.cancel}>
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy !== null || !code.trim()}>
              {t.confirmEmail}
            </Button>
            <Button onClick={() => void cancel()} disabled={busy !== null}>
              {t.otherEmail}
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={submit(requestCode)} className="grid gap-2" noValidate>
          <Field id="profile-email" label={t.newEmailLabel} help={t.newEmailHelp} error={errors.request}>
            <Input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <div>
            <Button type="submit" disabled={busy !== null || !email.trim()}>
              {t.sendCode}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
