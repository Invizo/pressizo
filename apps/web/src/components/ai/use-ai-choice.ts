"use client";

import type { AiModelList, AiProviderId, AiUse } from "@studio/core/ai/catalogue";
import { useRef, useState } from "react";
import { aiText as t } from "../../lib/ai-text";

/** The signed-in person's model, shared by every field of a page, and the lists to change it from. */
export type AiChoice = AiUse & {
  /** What each connected provider offers; a missing one is still loading. */
  lists: Partial<Record<AiProviderId, AiModelList>>;
  /** Loads the lists that are not there yet. */
  load: () => void;
  /** Uses the model from now on, here and on every other page. */
  pick: (provider: AiProviderId, model: string) => void;
  /** Why the last choice was not saved. */
  error: string | null;
};

type Own = { connected?: { provider: AiProviderId }[]; message?: string };

const getJson = async <T>(path: string): Promise<{ ok: boolean; data: T }> => {
  const res = await fetch(path, { credentials: "same-origin" });
  return { ok: res.ok, data: (await res.json()) as T };
};

/** `initial` comes from the server; null for a person who may not use AI writing help. */
export function useAiChoice(csrfToken: string, initial: AiUse | null): AiChoice | null {
  const [use, setUse] = useState(initial);
  const [lists, setLists] = useState<AiChoice["lists"]>({});
  const [error, setError] = useState<string | null>(null);
  const loading = useRef(new Set<AiProviderId>());
  const picks = useRef(0);
  if (!use) return null;

  async function loadList(provider: AiProviderId) {
    if (loading.current.has(provider) || lists[provider]?.models) return;
    loading.current.add(provider);
    let list: AiModelList;
    try {
      const { ok, data } = await getJson<AiModelList & { message?: string }>(
        `/api/ai/model?provider=${provider}`,
      );
      list = ok ? data : { models: null, typed: true, note: data.message ?? t.noNetwork };
    } catch {
      list = { models: null, typed: true, note: t.noNetwork };
    }
    loading.current.delete(provider);
    setLists((now) => ({ ...now, [provider]: list }));
  }

  async function load() {
    if (use!.team) return;
    const known = use!.connected;
    known.forEach((provider) => void loadList(provider));
    // A key added in another tab since this page was opened.
    try {
      const { ok, data } = await getJson<Own>("/api/ai/connection");
      if (!ok || !data.connected) return;
      const connected = data.connected.map((c) => c.provider);
      setUse((now) => now && { ...now, connected });
      connected.filter((p) => !known.includes(p)).forEach((provider) => void loadList(provider));
    } catch {
      // The lists above say that there is no connection.
    }
  }

  async function pick(provider: AiProviderId, model: string) {
    const before = use!;
    const mine = ++picks.current;
    setUse({ ...before, provider, model });
    setError(null);
    let message: string | null = null;
    try {
      const res = await fetch("/api/ai/model", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ provider, model }),
        credentials: "same-origin",
      });
      if (!res.ok) message = ((await res.json().catch(() => ({}))) as Own).message ?? t.noNetwork;
    } catch {
      message = t.noNetwork;
    }
    if (message === null || mine !== picks.current) return;
    setUse((now) => now && { ...now, provider: before.provider, model: before.model });
    setError(message);
  }

  return {
    ...use,
    lists,
    load: () => void load(),
    pick: (provider, model) => void pick(provider, model),
    error,
  };
}
