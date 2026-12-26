"use client";

import { AI_PROVIDERS, IMAGE_PROVIDER_IDS, type ImageProviderId } from "@studio/core/ai/catalogue";
import type { ImageModelSettings } from "@studio/core/ai/settings";
import { Button, Field, Input, Select, selectClass, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { aiPictureModelText as t, aiText } from "../../lib/ai-text";

export type AiPictureModelSettingProps = {
  csrfToken: string;
  /** The provider the card opens at. */
  startAt: ImageProviderId;
  models: ImageModelSettings;
  /** Changes when the Owner adds or removes a key of their own, so the list is loaded again. */
  keys: string;
};

/** The model that makes cover pictures, for each provider that can make them. */
export function AiPictureModelSetting({ csrfToken, startAt, models, keys }: AiPictureModelSettingProps) {
  const [provider, setProvider] = useState<ImageProviderId>(startAt);
  return (
    <section
      aria-labelledby="ai-image-model-heading"
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
    >
      <h2 id="ai-image-model-heading" className="text-md font-strong">
        {t.modelHeading}
      </h2>
      <p className="max-w-[70ch] text-text-2">{t.modelIntro}</p>
      <div className="grid max-w-[40rem] gap-2">
        <Field id="ai-image-model-provider" label={t.modelProviderLabel}>
          <select
            className={selectClass}
            value={provider}
            onChange={(e) => setProvider(e.target.value as ImageProviderId)}
          >
            {IMAGE_PROVIDER_IDS.map((id) => (
              <option key={id} value={id}>
                {AI_PROVIDERS[id].name}
              </option>
            ))}
          </select>
        </Field>
        {/* Keyed, so nothing typed or loaded for one provider shows under another. */}
        <ModelForm
          key={`${provider} ${keys}`}
          csrfToken={csrfToken}
          provider={provider}
          model={models[provider]}
        />
      </div>
    </section>
  );
}

type List = { available: string[] | null; availableNote: string | null };

function ModelForm({
  csrfToken,
  provider,
  model,
}: {
  csrfToken: string;
  provider: ImageProviderId;
  model: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(model ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState<List | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`/api/ai/picture-model?provider=${provider}`, {
          credentials: "same-origin",
          signal: stop.signal,
        });
        const data = (await res.json()) as Partial<List> & { message?: string };
        setList({
          available: data.available ?? null,
          availableNote: res.ok ? (data.availableNote ?? null) : (data.message ?? t.modelLoadFailed),
        });
      } catch {
        if (!stop.signal.aborted) setList({ available: null, availableNote: aiText.noNetwork });
      }
    })();
    return () => stop.abort();
  }, [provider]);

  async function save(next: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/picture-model", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ provider, model: next }),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setError(data.message ?? aiText.noNetwork);
        return;
      }
      if (!next) setValue("");
      toast.show({ title: next ? t.modelSaved : t.modelCleared, tone: "success" });
      router.refresh();
    } catch {
      setError(aiText.noNetwork);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save(value.trim());
      }}
      noValidate
    >
      {!list ? (
        <p role="status" className="text-sm text-text-2">
          {t.modelListLoading}
        </p>
      ) : list.available && list.available.length > 0 ? (
        <Field id="ai-image-model-pick" label={t.modelPick}>
          <Select
            options={list.available.map((id) => ({ value: id, label: id }))}
            placeholder={t.modelPickPlaceholder}
            value={list.available.includes(value) ? value : undefined}
            onValueChange={setValue}
          />
        </Field>
      ) : list.availableNote ? (
        <p className="text-sm text-text-2">{list.availableNote}</p>
      ) : null}
      <Field
        id="ai-image-model"
        label={t.modelLabel}
        help={model ? undefined : t.modelNone}
        error={error ?? undefined}
      >
        <Input
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy || !value.trim()}>
          {t.modelSave}
        </Button>
        {model ? (
          <Button onClick={() => void save("")} disabled={busy}>
            {t.modelClear}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
