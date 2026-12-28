"use client";

import { AI_PROVIDERS } from "@studio/core/ai/catalogue";
import { buttonClasses } from "@studio/ui";
import Link from "next/link";
import { useRef } from "react";
import { assistantText as t } from "../../lib/assistant-text";
import { useAssistant } from "./assistant";
import { Composer } from "./composer";

/** On Home the assistant's field is part of the page. It makes room for the panel when that is open. */
export function HomeAssistant() {
  const assistant = useAssistant();
  const field = useRef<HTMLTextAreaElement>(null);
  if (!assistant || assistant.isOpen) return null;
  const { ai, conversation } = assistant;
  if (!ai.provider)
    return (
      <section
        aria-label={t.homeLabel}
        className="flex flex-wrap items-center gap-3 rounded-lg bg-surface p-4 shadow-card"
      >
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="font-display text-md font-strong">{t.homeLabel}</h2>
          <p className="max-w-[65ch] text-sm text-text-2">{t.noKeyBody}</p>
        </div>
        <Link href="/settings#ai" className={buttonClasses()}>
          {t.noKeyAction}
        </Link>
      </section>
    );
  return (
    <section aria-label={t.homeLabel} className="grid gap-2">
      <Composer
        assistant={assistant}
        field={field}
        note={ai.model ? t.sees(AI_PROVIDERS[ai.provider].name) : t.modelNeeded}
        onSend={assistant.ask}
      />
      {conversation.chat ? (
        <button
          type="button"
          onClick={assistant.open}
          className="w-fit px-2 text-left text-sm text-link underline underline-offset-2 hover:text-link-hover touch:min-h-tap"
        >
          {t.backToChat}: {conversation.chat.title}
        </button>
      ) : null}
    </section>
  );
}
