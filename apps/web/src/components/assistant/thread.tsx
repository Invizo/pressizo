"use client";

import type { ChatEntry } from "@studio/core/assistant/types";
import { Button, CheckIcon, CopyIcon, LoadingState, Tooltip } from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { assistantText as t } from "../../lib/assistant-text";
import { AttachmentList } from "./attachment-list";
import { ChangeCard } from "./change-card";
import { countSteps, mayGoOn } from "./conversation";
import { Markdown } from "./markdown";
import type { ConversationControl } from "./use-conversation";

/** What was said, the newest at the foot. */
export function Thread({ conversation, empty }: { conversation: ConversationControl; empty: ReactNode }) {
  const { entries, working, elsewhere, error, loading, next } = conversation;
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const count = entries.filter((e) => e.kind === "user").length;

  // The newest words stay in view unless the person has scrolled away to read. Their own message always shows.
  useEffect(() => {
    atEnd.current = true;
  }, [count]);
  useEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
  }, [entries, working, error]);

  const last = entries.at(-1);
  const goOn = mayGoOn(conversation);
  return (
    <div
      ref={box}
      role="region"
      aria-label={t.thread}
      tabIndex={0}
      aria-busy={working}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
      }}
      // Relative, so that the hidden texts for screen readers scroll in here and do not make the page longer.
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 -outline-offset-2"
    >
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 py-4">
        {loading ? (
          <LoadingState what={t.loading.replace(/^Loading /, "")} />
        ) : entries.length === 0 ? (
          empty
        ) : (
          <ol className="m-0 grid list-none gap-4 p-0">
            {entries.map((entry, i) => (
              <Entry
                key={i}
                entry={entry}
                // Not for what is said between two steps, only for what the assistant ends with.
                whole={!working && (i === entries.length - 1 || entries[i + 1]?.kind === "user")}
                conversation={conversation}
              />
            ))}
          </ol>
        )}
        {working && last?.kind !== "assistant" ? (
          <p className="text-sm text-text-2 motion-safe:animate-pulse">{t.working}</p>
        ) : null}
        {elsewhere ? <p className="text-sm text-text-2">{t.elsewhere}</p> : null}
        {error ? (
          <p role="alert" className="text-sm font-medium text-crit">
            {error}
          </p>
        ) : null}
        {goOn ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={conversation.goOn}>{error ? t.tryAgain : t.goOn}</Button>
            {error || (last?.kind === "assistant" && last.stopped) ? null : (
              <span className="text-xs text-text-2">{t.notFinished}</span>
            )}
          </div>
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {working ? t.working : next === "decide" ? t.waiting : last?.kind === "assistant" ? t.finished : ""}
      </p>
    </div>
  );
}

function Entry({
  entry,
  whole,
  conversation,
}: {
  entry: ChatEntry;
  whole: boolean;
  conversation: ConversationControl;
}) {
  if (entry.kind === "user")
    return (
      <li className="grid justify-items-end gap-1.5 pl-10">
        <span className="sr-only">{t.you}: </span>
        {entry.files ? <AttachmentList files={entry.files} className="justify-end" /> : null}
        {entry.text ? (
          <p className="m-0 whitespace-pre-wrap rounded-panel bg-neutral-bg px-4 py-2.5 text-sm [overflow-wrap:anywhere]">
            {entry.text}
          </p>
        ) : null}
      </li>
    );
  if (entry.kind === "steps")
    return (
      <li>
        <ul className="m-0 grid list-none gap-1 p-0">
          {countSteps(entry.steps).map(({ step, times }) => (
            <li key={step} className="flex items-start gap-1.5 text-xs text-text-2">
              <CheckIcon size={14} className="mt-px flex-none" />
              {t.times(step, times)}
            </li>
          ))}
        </ul>
      </li>
    );
  if (entry.kind === "changes")
    return (
      <li>
        <ChangeCard changes={entry.changes} onDecide={conversation.decide} />
      </li>
    );
  const text = entry.text.trim();
  return (
    <li className="grid gap-1.5" data-testid="assistant-answer">
      {text ? <Markdown text={text} /> : null}
      {entry.stopped ? <p className="text-xs text-text-2">{t.stopped}</p> : null}
      {text && whole ? <CopyButton text={text} /> : null}
    </li>
  );
}

function CopyButton({ text }: { text: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      setResult("failed");
    }
    timer.current = setTimeout(() => setResult(null), 2500);
  }
  return (
    <div className="-ml-1.5 flex items-center gap-1 touch:-ml-3.5">
      <Tooltip content={t.copy} side="bottom">
        <button
          type="button"
          aria-label={t.copy}
          onClick={() => void copy()}
          className="grid size-7 flex-none place-items-center rounded-md text-text-2 hover:bg-hover hover:text-text active:bg-pressed touch:size-tap"
        >
          {result === "copied" ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
        </button>
      </Tooltip>
      {/* The check mark says it to the eye, so only a failure needs words on the screen. */}
      <span role="status" className={result === "failed" ? "text-xs text-crit" : "sr-only"}>
        {result === "copied" ? t.copied : result === "failed" ? t.copyFailed : ""}
      </span>
    </div>
  );
}
