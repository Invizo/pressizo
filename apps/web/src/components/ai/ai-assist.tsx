"use client";

import type { AiAction } from "@studio/core/ai/instructions";
import { Button } from "@studio/ui";
import { useEffect, useId, useReducer, useRef } from "react";
import { aiText as t } from "../../lib/ai-text";
import { askAi } from "./ask";
import {
  CLOSED,
  canSend,
  continues,
  isWriting,
  reduce,
  requestFor,
  targetOf,
  withoutLast,
  type Snapshot,
  type Target,
} from "./chat-model";
import { ChatPanel } from "./chat-panel";
import type { AiChoice } from "./use-ai-choice";

/**
 * What a host (a textarea, the rich text editor) gives the chat. The chat never reaches into the field: `read` is
 * called when a button is pressed and when a draft is inserted; `apply` is called once, when an answer is used.
 */
export type AiField = {
  read: () => Snapshot;
  /** Replaces only `target` with the suggestion. Returns false when the field changed since `read`. */
  apply: (snapshot: Snapshot, target: Target, suggestion: string) => boolean;
};

export type AiAssistProps = {
  csrfToken: string;
  /** The person's provider and model, shared by all fields of the page. */
  ai: AiChoice;
  /** Names the field for people using a screen reader, for example "Post text". */
  fieldLabel: string;
  field: AiField;
  /** The app the text belongs to, when it belongs to one (checked against the member's scope). */
  app?: string;
  /** The longest result wanted, sent with Shorten (a network's limit, 160 for a description). */
  maxChars?: number;
  /** Told when a suggestion was applied, for a live region in the host. */
  onApplied?: () => void;
  testId?: string;
};

const BUTTONS: { action: AiAction; label: string }[] = [
  { action: "draft", label: t.draft },
  { action: "rewrite", label: t.rewrite },
  { action: "shorten", label: t.shorten },
];

/** Draft, Rewrite and Shorten for one field, each a chat. The host decides whether the member has `ai.use`. */
export function AiAssist({
  csrfToken,
  ai,
  fieldLabel,
  field,
  app,
  maxChars,
  onApplied,
  testId,
}: AiAssistProps) {
  const uid = useId();
  const [{ open, chat }, dispatch] = useReducer(reduce, CLOSED);
  const opener = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const abort = useRef<AbortController | null>(null);
  const { provider, model } = ai;

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open, chat?.action, chat?.snapshot]);

  function start(action: AiAction, button: HTMLButtonElement) {
    const snapshot = field.read();
    opener.current = button;
    if (!continues(chat, action, snapshot)) abort.current?.abort();
    dispatch({ type: "open", action, snapshot });
    input.current?.focus();
  }

  function restart() {
    abort.current?.abort();
    dispatch({ type: "restart", snapshot: field.read() });
  }

  function close() {
    abort.current?.abort();
    dispatch({ type: "close" });
    opener.current?.focus();
  }

  function stop() {
    abort.current?.abort();
    dispatch({ type: "stopped" });
    input.current?.focus();
  }

  async function send(again = false) {
    if (!chat || !provider || !model || isWriting(chat)) return;
    const before = again ? withoutLast(chat) : chat;
    const ask = again ? (chat.exchanges.at(-1)?.ask ?? "") : chat.ask;
    if (!canSend(before, ask)) return;
    const { body } = requestFor(before, ask, maxChars);
    dispatch({ type: "send", ask, provider, model, again });
    input.current?.focus();
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    const result = await askAi({
      csrfToken,
      body: { ...body, app, provider, model },
      signal,
      onText: (text) => {
        if (!signal.aborted) dispatch({ type: "text", text });
      },
    });
    if (signal.aborted) return;
    dispatch(result.ok ? { type: "done" } : { type: "failed", message: result.message });
  }

  function use(answer: string) {
    if (!chat) return;
    // A draft was not made from the text, so it goes where the cursor is now.
    const snapshot = chat.action === "draft" ? field.read() : chat.snapshot;
    if (!field.apply(snapshot, targetOf(snapshot, chat.action), answer)) {
      dispatch({ type: "note", note: t.changedWhileOpen });
      return;
    }
    abort.current?.abort();
    dispatch({ type: "used" });
    onApplied?.();
    opener.current?.focus();
  }

  return (
    <div
      className="grid gap-2"
      role="group"
      aria-label={t.groupHeading}
      aria-describedby={`${uid}-for`}
      data-testid={testId}
      // Also from the button that opened it, where the focus stays while there is no key to write with.
      onKeyDown={(e) => {
        if (open && e.key === "Escape" && !e.defaultPrevented) close();
      }}
    >
      <span id={`${uid}-for`} className="sr-only">
        {t.appliesTo(fieldLabel)}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-text-2">{t.groupHeading}</span>
        {BUTTONS.map((b) => (
          <Button
            key={b.action}
            aria-expanded={open && chat?.action === b.action}
            onClick={(e) => start(b.action, e.currentTarget)}
          >
            {b.label}
          </Button>
        ))}
      </div>
      {!open || !chat ? null : provider ? (
        <ChatPanel
          chat={chat}
          ai={{ ...ai, provider }}
          maxChars={maxChars}
          input={input}
          onType={(ask) => dispatch({ type: "type", ask })}
          onSend={() => void send()}
          onStop={stop}
          onTryAgain={() => void send(true)}
          onUse={use}
          onNewChat={restart}
          onClose={close}
        />
      ) : (
        <NotConnected mayConnect={ai.mayConnect} onClose={close} />
      )}
    </div>
  );
}

/** Shown instead of a chat while there is no key to write with: where to connect one, or whom to ask. */
export function NotConnected({ mayConnect, onClose }: { mayConnect: boolean; onClose: () => void }) {
  return (
    <section
      aria-labelledby="ai-not-connected"
      className="grid gap-2 rounded-md border border-border p-3"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <h3 id="ai-not-connected" className="text-sm font-strong">
        {mayConnect ? t.notConnectedHeading : t.askHeading}
      </h3>
      <p className="text-sm text-text-2">{mayConnect ? t.notConnectedBody : t.askBody}</p>
      <div className="flex flex-wrap gap-2">
        {mayConnect ? (
          <a
            className="inline-flex min-h-7 items-center rounded-md bg-primary px-3 text-xs font-medium text-on-primary touch:min-h-tap"
            href="/settings#ai"
          >
            {t.notConnectedAction}
          </a>
        ) : null}
        <Button onClick={onClose}>{t.cancel}</Button>
      </div>
    </section>
  );
}
