"use client";

import { AI_PROVIDERS } from "@studio/core/ai/catalogue";
import { Button, CloseIcon } from "@studio/ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { aiText as t } from "../../lib/ai-text";
import {
  canSend,
  isFollowUp,
  isWriting,
  requestFor,
  targetOf,
  withoutLast,
  type Chat,
  type Exchange,
} from "./chat-model";
import { ModelPicker } from "./model-picker";
import type { AiChoice } from "./use-ai-choice";

const USE = { selection: t.acceptSelection, whole: t.acceptWhole, insert: t.acceptInsert } as const;
const SCOPE = { selection: t.textSelection, whole: t.textWhole } as const;
const ASK = { draft: t.askDraft, rewrite: t.askRewrite, shorten: t.askShorten } as const;
const TITLE = { draft: t.draft, rewrite: t.rewrite, shorten: t.shorten } as const;

export type ChatPanelProps = {
  chat: Chat;
  ai: AiChoice & { provider: NonNullable<AiChoice["provider"]> };
  maxChars?: number | undefined;
  /** The message field, which gets the focus when the chat opens. */
  input?: Ref<HTMLTextAreaElement>;
  onType: (ask: string) => void;
  onSend: () => void;
  onStop: () => void;
  onTryAgain: () => void;
  onUse: (answer: string) => void;
  onNewChat: () => void;
  onClose: () => void;
};

/** The chat of one field: the text it works on, the messages, and one field to write the next one. */
export function ChatPanel({
  chat,
  ai,
  maxChars,
  input,
  onType,
  onSend,
  onStop,
  onTryAgain,
  onUse,
  onNewChat,
  onClose,
}: ChatPanelProps) {
  const id = useId();
  const thread = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const panel = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  const last = chat.exchanges.at(-1);
  const writing = isWriting(chat);
  const target = targetOf(chat.snapshot, chat.action);
  const ready = ai.model !== null && canSend(chat, chat.ask);
  const providerName = AI_PROVIDERS[ai.provider].name;

  // The newest words stay in view, and the message field under them, unless the person has scrolled away to read.
  useEffect(() => {
    if (thread.current && atEnd.current) thread.current.scrollTop = thread.current.scrollHeight;
    if (!panel.current || !bar.current) return;
    const { bottom, height: now } = panel.current.getBoundingClientRect();
    const grown = now - height.current;
    height.current = now;
    if (bottom - grown <= window.innerHeight) bar.current.scrollIntoView({ block: "nearest" });
  }, [chat.exchanges]);

  // In braces: some browsers answer scrollIntoView with a promise, which React would take for a cleanup function.
  useEffect(() => {
    bar.current?.scrollIntoView({ block: "nearest" });
  }, [chat.action, chat.snapshot]);

  function send() {
    if (writing || !ready) return;
    atEnd.current = true;
    bar.current?.scrollIntoView({ block: "nearest" });
    onSend();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter also confirms a word in some languages, and starts a new line on a phone.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (window.matchMedia?.("(pointer: coarse)").matches) return;
    event.preventDefault();
    send();
  }

  return (
    <section
      ref={panel}
      aria-labelledby={`${id}-h`}
      className="grid rounded-lg border border-border bg-surface"
      onKeyDown={(e) => {
        // The model menu has already closed itself with this key.
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="flex items-center gap-2 border-b border-border py-1.5 pl-3 pr-1.5">
        <h3 id={`${id}-h`} className="flex-auto text-sm font-strong">
          {TITLE[chat.action]}
        </h3>
        {chat.exchanges.length > 0 ? (
          <Button variant="plain" onClick={onNewChat}>
            {t.newChat}
          </Button>
        ) : null}
        <Button variant="plain" size="icon" aria-label={t.close} onClick={onClose}>
          <CloseIcon size={18} />
        </Button>
      </div>

      <div
        ref={thread}
        role="region"
        aria-label={t.threadLabel}
        tabIndex={0}
        aria-busy={writing}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        // Relative for the hidden texts in it, as in the thread of the assistant.
        className="relative grid max-h-[min(30rem,55dvh)] content-start gap-4 overflow-y-auto p-3 -outline-offset-2"
      >
        {target.scope === "insert" ? null : (
          <figure className="m-0 grid gap-1">
            <figcaption className="text-xs text-text-2">{SCOPE[target.scope]}</figcaption>
            <blockquote
              data-testid="ai-original"
              className="m-0 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-md bg-hover px-3 py-2 text-sm [overflow-wrap:anywhere]"
            >
              {target.text.trim() ? target.text : t.nothingToSend}
            </blockquote>
          </figure>
        )}
        {chat.exchanges.length === 0 ? (
          <p className="max-w-[65ch] text-sm text-text-2">{t.empty}</p>
        ) : (
          <ol className="m-0 grid list-none gap-4 p-0">
            {chat.exchanges.map((exchange, i) => (
              <Message
                key={i}
                exchange={exchange}
                asked={exchange.ask || (chat.action === "shorten" ? t.askedShorten : t.askedRewrite)}
                maxChars={chat.action === "shorten" ? maxChars : undefined}
                useLabel={USE[target.scope]}
                onUse={() => onUse(exchange.answer.trim())}
                onTryAgain={i === chat.exchanges.length - 1 ? onTryAgain : undefined}
              />
            ))}
          </ol>
        )}
        {chat.note ? (
          <p role="alert" className="text-sm font-medium text-crit">
            {chat.note}
          </p>
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {writing ? t.writing(AI_PROVIDERS[last!.provider].name) : last?.state === "done" ? t.finished : ""}
      </p>

      <div ref={bar} className="grid scroll-mb-3 gap-2 border-t border-border p-3">
        <label htmlFor={`${id}-ask`} className="w-fit text-xs font-medium">
          {writing || isFollowUp(chat) ? t.askNext : ASK[chat.action]}
        </label>
        <div className="grid gap-1 rounded-lg border border-input-border bg-surface p-1.5 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1 has-[textarea:focus-visible]:outline-focus">
          <textarea
            id={`${id}-ask`}
            ref={input}
            aria-describedby={`${id}-goes`}
            rows={2}
            maxLength={1000}
            value={chat.ask}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={onKeyDown}
            className="field-sizing-content max-h-40 min-h-12 w-full resize-none border-0 bg-transparent px-1.5 py-1 text-sm text-text outline-none touch:text-base"
          />
          <div className="flex items-center justify-between gap-2">
            <ModelPicker ai={ai} />
            {writing ? (
              <Button
                key="stop"
                className="shrink-0"
                onClick={(e) => {
                  // The second click of a double click on Send.
                  if (e.detail < 2) onStop();
                }}
              >
                {t.stop}
              </Button>
            ) : (
              <Button key="send" variant="primary" className="shrink-0" disabled={!ready} onClick={send}>
                {t.send}
              </Button>
            )}
          </div>
        </div>
        {ai.error ? (
          <p role="alert" className="text-xs font-medium text-crit">
            {t.modelNotSaved(ai.error)}
          </p>
        ) : null}
        <p id={`${id}-goes`} className="text-xs text-text-2">
          {ai.model ? t.goesTo(providerName, ai.team) : ai.team ? t.teamModelNeeded : t.modelNeeded}{" "}
          <span className="touch:hidden">{t.enterSends}</span>
        </p>
        <Sent chat={chat} maxChars={maxChars} />
      </div>
    </section>
  );
}

function Message({
  exchange,
  asked,
  maxChars,
  useLabel,
  onUse,
  onTryAgain,
}: {
  exchange: Exchange;
  asked: string;
  maxChars: number | undefined;
  useLabel: string;
  onUse: () => void;
  onTryAgain: (() => void) | undefined;
}) {
  const { state, provider, model } = exchange;
  const answer = exchange.answer.trimStart();
  const { name } = AI_PROVIDERS[provider];
  const length = answer.trimEnd().length;
  const retry = onTryAgain && (state === "failed" || (state === "stopped" && !answer));
  return (
    <li className="grid gap-3">
      <p className="m-0 max-w-[85%] justify-self-end whitespace-pre-wrap rounded-lg bg-pressed px-3 py-2 text-sm [overflow-wrap:anywhere]">
        <span className="sr-only">{t.you}: </span>
        {asked}
      </p>
      <div className="grid gap-1.5">
        <p className="text-xs text-text-2 [overflow-wrap:anywhere]">{model}</p>
        {answer ? (
          <p
            data-testid="ai-answer"
            className="max-w-[75ch] whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]"
          >
            {answer}
            {state === "writing" ? (
              <span aria-hidden="true" className="ml-0.5 inline-block h-4 w-1.5 bg-text align-text-bottom" />
            ) : null}
          </p>
        ) : state === "writing" ? (
          <p className="text-sm text-text-2">{t.waiting(name)}</p>
        ) : null}
        {state === "stopped" ? (
          <p className="text-xs text-text-2">{answer ? t.stopped : t.stoppedEarly}</p>
        ) : null}
        {state === "failed" ? (
          <p role="alert" className="text-sm font-medium text-crit">
            {exchange.message}
          </p>
        ) : null}
        {state !== "writing" && maxChars && length > maxChars ? (
          <p className="text-xs text-text-2">{t.tooLong(length, maxChars)}</p>
        ) : null}
        {state === "writing" || !(answer || retry) ? null : (
          <div className="flex flex-wrap gap-2 pt-0.5">
            {answer ? (
              <>
                <Button onClick={onUse}>{useLabel}</Button>
                <CopyButton text={answer.trimEnd()} />
              </>
            ) : null}
            {retry ? <Button onClick={onTryAgain}>{t.tryAgain}</Button> : null}
          </div>
        )}
      </div>
    </li>
  );
}

function CopyButton({ text }: { text: string }) {
  const [label, setLabel] = useState<string>(t.copy);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setLabel(t.copied);
    } catch {
      setLabel(t.copyFailed);
    }
    timer.current = setTimeout(() => setLabel(t.copy), 2500);
  }
  return (
    <Button onClick={() => void copy()} aria-live="polite">
      {label}
    </Button>
  );
}

const box =
  "m-0 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md bg-hover p-2 font-sans text-xs [overflow-wrap:anywhere]";

/** Everything the provider receives, word for word: with the message being typed, or with the one just sent. */
function Sent({ chat, maxChars }: { chat: Chat; maxChars: number | undefined }) {
  const { shown } = isWriting(chat)
    ? requestFor(withoutLast(chat), chat.exchanges.at(-1)!.ask, maxChars)
    : requestFor(chat, chat.ask, maxChars);
  return (
    <details className="text-xs">
      <summary className="w-fit content-center text-link touch:min-h-tap">{t.sentSummary}</summary>
      <dl className="m-0 mt-2 grid gap-2">
        <div className="grid gap-1">
          <dt className="font-medium">{t.sentInstruction}</dt>
          <dd data-testid="ai-sent-instruction" tabIndex={0} className={box}>
            {shown.instruction}
          </dd>
        </div>
        {shown.messages.map((message, i) => (
          <div key={i} className="grid gap-1">
            <dt className="font-medium">
              {i === 0 ? t.sentText : message.role === "assistant" ? t.sentAnswer : t.you}
            </dt>
            <dd data-testid="ai-sent-message" tabIndex={0} className={box}>
              {message.text}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
