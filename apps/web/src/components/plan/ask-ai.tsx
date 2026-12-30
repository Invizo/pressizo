"use client";

import { AI_PROVIDERS } from "@studio/core/ai/catalogue";
import { Button } from "@studio/ui";
import type { ReactNode } from "react";
import { aiText } from "../../lib/ai-text";
import { draftText as t } from "../../lib/plan-text";
import { ModelPicker } from "../ai/model-picker";
import type { AiChoice } from "../ai/use-ai-choice";
import type { AiRequest } from "./draft-model";

type Answer = { suggestion: string } | { refused: string } | { stopped: true };

/** Sends one request to the member's own provider. A stopped request says so instead of failing. */
export async function askAi(
  csrfToken: string,
  { provider, model }: Pick<AiChoice, "provider" | "model">,
  body: AiRequest["body"],
  signal: AbortSignal,
): Promise<Answer> {
  try {
    const res = await fetch("/api/ai/suggest", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify({ ...body, provider, model }),
      credentials: "same-origin",
      signal,
    });
    const data = (await res.json().catch(() => ({}))) as { suggestion?: string; message?: string };
    if (signal.aborted) return { stopped: true };
    return res.ok && data.suggestion
      ? { suggestion: data.suggestion }
      : { refused: data.message ?? aiText.noNetwork };
  } catch {
    return signal.aborted ? { stopped: true } : { refused: aiText.noNetwork };
  }
}

const box =
  "max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-hover p-2 text-xs [overflow-wrap:anywhere]";

/** The exact words that leave the Studio, closed until someone wants to read them. */
export function WhatIsSent({
  provider,
  team,
  shown,
}: {
  provider: keyof typeof AI_PROVIDERS;
  team: boolean;
  shown: AiRequest["shown"];
}) {
  return (
    <details className="min-w-0">
      <summary className="w-fit min-h-7 py-1 text-sm text-link underline touch:min-h-tap touch:py-3">
        {t.sent}
      </summary>
      <div className="mt-1 grid gap-2">
        <p className="text-sm">{t.sentHeading(AI_PROVIDERS[provider].name, team)}</p>
        <div className="grid gap-1">
          <p className="text-xs font-medium">{t.sentInstruction}</p>
          <pre data-testid="draft-sent-instruction" tabIndex={0} className={box}>
            {shown.instruction}
          </pre>
        </div>
        <div className="grid gap-1">
          <p className="text-xs font-medium">{t.sentText}</p>
          <pre data-testid="draft-sent-text" tabIndex={0} className={box}>
            {shown.text}
          </pre>
        </div>
      </div>
    </details>
  );
}

/** The model, the button that sends, and what else can be done instead. */
export function SendRow({
  ai,
  label,
  onSend,
  modal = false,
  note,
  children,
}: {
  ai: AiChoice;
  label: string;
  onSend: () => void;
  /** The row is inside a dialog. */
  modal?: boolean;
  note?: string;
  children?: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <ModelPicker ai={ai} modal={modal} />
        <Button variant="primary" onClick={onSend} disabled={!ai.model}>
          {label}
        </Button>
        {children}
        {note ? <span className="text-xs text-text-2">{note}</span> : null}
      </div>
      {ai.error ? (
        <p role="alert" className="text-xs font-medium text-crit">
          {aiText.modelNotSaved(ai.error)}
        </p>
      ) : ai.model ? null : (
        <p className="text-xs text-text-2">{ai.team ? aiText.teamModelNeeded : aiText.modelNeeded}</p>
      )}
    </div>
  );
}

/** What is shown while the provider answers. */
export function Waiting({ provider, onStop }: { provider: keyof typeof AI_PROVIDERS; onStop: () => void }) {
  return (
    <>
      <p role="status" className="text-sm">
        {t.sending(AI_PROVIDERS[provider].name)}
      </p>
      <div>
        <Button onClick={onStop}>{t.stop}</Button>
      </div>
    </>
  );
}
