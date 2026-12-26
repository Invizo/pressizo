"use client";

import { AI_PROVIDER_IDS, AI_PROVIDERS, type AiProviderId } from "@studio/core/ai/catalogue";
import { Badge, Button, Field, Input, selectClass, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { aiText as t } from "../../lib/ai-text";

type Reply = { inUse?: AiProviderId | null; message?: string };

async function post(path: string, csrf: string, body: unknown): Promise<{ ok: boolean; data: Reply }> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Reply };
  } catch {
    return { ok: false, data: { message: t.noNetwork } };
  }
}

export type AiConnectionPanelProps = {
  csrfToken: string;
  /** The provider the card opens at. */
  startAt: AiProviderId;
  inUse: AiProviderId | null;
  /**
   * The providers with a stored key; `checkedAt` already formatted in the workspace time zone, `mask` the key with
   * everything but its end hidden, or null when it can no longer be read.
   */
  connected: { provider: AiProviderId; checkedAt: string; model: string | null; mask: string | null }[];
  /** False when the member's role lacks "use AI writing help": keys can then only be removed. */
  canUse: boolean;
};

export function AiConnectionPanel({ csrfToken, startAt, inUse, connected, canUse }: AiConnectionPanelProps) {
  const router = useRouter();
  const toast = useToast();
  const [provider, setProvider] = useState<AiProviderId>(startAt);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<null | "connect" | "use" | "remove">(null);
  const [error, setError] = useState<string | null>(null);

  const info = AI_PROVIDERS[provider];
  const stored = connected.find((c) => c.provider === provider);

  async function act(kind: "connect" | "use" | "remove") {
    setBusy(kind);
    setError(null);
    const path = {
      connect: "/api/ai/connection",
      use: "/api/ai/connection/use",
      remove: "/api/ai/connection/remove",
    }[kind];
    const result = await post(path, csrfToken, kind === "connect" ? { provider, key } : { provider });
    setBusy(null);
    if (!result.ok) {
      setError(result.data.message ?? t.noNetwork);
      return;
    }
    const next = result.data.inUse;
    const title =
      kind === "connect"
        ? t.connectedToast
        : kind === "use"
          ? t.usingToast(info.name)
          : next
            ? t.removedNextToast(info.name, AI_PROVIDERS[next].name)
            : t.removedToast(info.name);
    setKey("");
    toast.show({ title, tone: "success" });
    router.refresh();
  }

  function connect(event: React.FormEvent) {
    event.preventDefault();
    if (!key.trim()) setError(t.keyEmpty);
    else void act("connect");
  }

  const option = (id: AiProviderId) => {
    const { name } = AI_PROVIDERS[id];
    if (id === inUse) return t.optionInUse(name);
    return connected.some((c) => c.provider === id) ? t.optionConnected(name) : name;
  };

  const remove = stored ? (
    <Button onClick={() => void act("remove")} disabled={busy !== null}>
      {t.remove}
    </Button>
  ) : null;

  return (
    <section
      id="ai"
      aria-labelledby="ai-heading"
      className="grid scroll-mt-4 gap-3 rounded-lg bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ai-heading" className="flex-auto text-md font-strong">
          {t.settingsHeading}
        </h2>
        <Badge tone={stored ? "ok" : "neutral"}>{stored ? t.statusConnected : t.statusNotConnected}</Badge>
      </div>
      <p className="max-w-[70ch] text-text-2">{t.settingsIntro}</p>
      <div className="grid max-w-[40rem] gap-2">
        <Field id="ai-provider" label={t.providerLabel}>
          <select
            className={selectClass}
            value={provider}
            disabled={busy !== null}
            onChange={(e) => {
              setProvider(e.target.value as AiProviderId);
              setKey("");
              setError(null);
            }}
          >
            {AI_PROVIDER_IDS.map((id) => (
              <option key={id} value={id}>
                {option(id)}
              </option>
            ))}
          </select>
        </Field>
        <p className="text-sm text-text-2">
          {inUse ? `${t.inUseNote(AI_PROVIDERS[inUse].name)} ` : ""}
          {stored
            ? `${stored.model ? t.modelNote(stored.model) : t.noModelNote} ${t.checkedAt(stored.checkedAt)}`
            : ""}
        </p>
      </div>
      {canUse ? (
        <form onSubmit={connect} className="grid max-w-[40rem] gap-2" noValidate>
          <Field
            id="ai-key"
            label={info.keyLabel}
            help={[stored ? (stored.mask ? t.keyMasked : t.keyUnreadable) : t.keyHelp, info.keyNote]
              .filter(Boolean)
              .join(" ")}
            error={error ?? undefined}
          >
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={stored?.mask ?? undefined}
              className="placeholder:text-text!"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </Field>
          <a
            className="inline-flex min-h-6 items-center justify-self-start text-sm underline touch:min-h-tap"
            href={info.keyPage}
            target="_blank"
            rel="noreferrer"
          >
            {t.keyPageLink(info.name)}
          </a>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy !== null}>
              {busy === "connect" ? t.checking : stored ? t.replace : t.connect}
            </Button>
            {stored && provider !== inUse ? (
              <Button onClick={() => void act("use")} disabled={busy !== null}>
                {t.use(info.name)}
              </Button>
            ) : null}
            {remove}
          </div>
        </form>
      ) : (
        <>
          {error ? (
            <p role="alert" className="text-sm font-medium text-crit">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">{remove}</div>
        </>
      )}
    </section>
  );
}
