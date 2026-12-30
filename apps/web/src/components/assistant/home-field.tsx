"use client";

import { buttonClasses } from "@studio/ui";
import Link from "next/link";
import { useRef } from "react";
import { assistantText as t } from "../../lib/assistant-text";
import { useAssistant } from "./assistant";
import { Composer } from "./composer";
import { chipButton, Suggestions } from "./suggestions";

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
          <p className="max-w-[65ch] text-sm text-text-2">{ai.mayConnect ? t.noKeyBody : t.askBody}</p>
        </div>
        {ai.mayConnect ? (
          <Link href="/settings#ai" className={buttonClasses()}>
            {t.noKeyAction}
          </Link>
        ) : null}
      </section>
    );
  return (
    <section aria-label={t.homeLabel} className="mx-auto grid w-full max-w-3xl gap-3">
      <Composer assistant={assistant} field={field} onSend={assistant.ask} />
      {conversation.chat ? (
        <button type="button" onClick={assistant.open} className={`${chipButton} justify-self-center`}>
          {t.backToChat}: {conversation.chat.title}
        </button>
      ) : (
        <Suggestions
          assistant={assistant}
          field={field}
          className="justify-center phone:-mx-3 phone:flex-nowrap phone:justify-start phone:overflow-x-auto phone:px-3 phone:py-1 phone:[&>li]:flex-none"
        />
      )}
    </section>
  );
}
