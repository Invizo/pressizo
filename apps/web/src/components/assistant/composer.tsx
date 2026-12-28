"use client";

import { ASSISTANT_LIMITS, type Mention } from "@studio/core/assistant/types";
import {
  ArrowUpIcon,
  CloseIcon,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  PlusIcon,
  StopIcon,
} from "@studio/ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { aiText } from "../../lib/ai-text";
import { assistantText as t } from "../../lib/assistant-text";
import { ModelPicker } from "../ai/model-picker";
import type { Assistant } from "./assistant";
import { call } from "./stream";
import type { Outgoing } from "./use-conversation";

export type MentionItem = Mention & { kind: "blog" | "social" };
const SEARCH_MS = 200;

/** The words after an "@" right before the cursor, or null when nobody is mentioning anything. */
export function mentionAt(text: string, caret: number): { from: number; search: string } | null {
  const match = /(?:^|[\s(])@([^@\n]{0,40})$/.exec(text.slice(0, caret));
  return match ? { from: caret - match[1]!.length - 1, search: match[1]! } : null;
}

/** The message field with its menu, the model, and the round button that sends or stops. */
export function Composer({
  assistant,
  field,
  note,
  onSend,
}: {
  assistant: Assistant;
  field: RefObject<HTMLTextAreaElement | null>;
  note: string;
  onSend: (message: Outgoing) => void;
}) {
  const { ai, draft, setDraft, conversation } = assistant;
  const id = useId();
  const { working, queue, next } = conversation;
  const text = draft.text.trim();
  const tooLong = text.length > ASSISTANT_LIMITS.textChars;
  const ready = text !== "" && !tooLong && ai.model !== null && !conversation.elsewhere;
  const mention = useMentions(draft.text, field);

  /** Send and Stop take each other's place, so the keyboard goes on in the field. Not on a phone: it would open. */
  function toField() {
    if (!window.matchMedia("(pointer: coarse)").matches) field.current?.focus({ preventScroll: true });
  }

  function send() {
    if (!ready) return;
    const mentions = draft.mentions.filter((m) => text.includes(`@${m.title}`));
    setDraft({ text: "", mentions: [] });
    onSend({ text, mentions });
    toField();
  }

  function pick(item: MentionItem) {
    const at = mention.at;
    if (!at) return;
    const caret = at.from + item.title.length + 2;
    const rest = draft.text.slice(at.from + at.search.length + 1);
    setDraft({
      text: `${draft.text.slice(0, at.from)}@${item.title} ${rest.trimStart()}`,
      mentions: [
        ...draft.mentions.filter((m) => m.path !== item.path),
        { title: item.title, path: item.path },
      ],
    });
    mention.close();
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(caret, caret);
    });
  }

  function startMention() {
    const before = draft.text;
    const next = `${before}${before && !/\s$/.test(before) ? " " : ""}@`;
    setDraft({ ...draft, text: next });
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(next.length, next.length);
      mention.read();
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (mention.items.length > 0) {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (step) {
        event.preventDefault();
        return mention.move(step);
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        return pick(mention.items[mention.active]!);
      }
    }
    if (event.key === "Escape" && mention.at) {
      event.preventDefault();
      return mention.close();
    }
    // Enter starts a new line on a phone.
    if (event.key !== "Enter" || event.shiftKey || window.matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    send();
  }

  return (
    <div className="grid gap-2">
      {queue.length > 0 ? (
        <ul className="m-0 grid list-none gap-1 p-0">
          {queue.map((message, i) => (
            <li
              key={i}
              className="flex items-center gap-2 rounded-md bg-surface-2 py-1 pl-3 pr-1 text-xs text-text-2"
            >
              <span className="min-w-0 flex-1 truncate">
                {next === "decide" ? t.queuedAfter : t.queued}:{" "}
                <span className="text-text">{message.text}</span>
              </span>
              <button
                type="button"
                aria-label={t.unqueue(message.text)}
                onClick={() => conversation.unqueue(i)}
                className="grid size-7 flex-none place-items-center rounded-md hover:bg-hover hover:text-text touch:size-tap"
              >
                <CloseIcon size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative">
        {mention.at && (mention.items.length > 0 || mention.note) ? (
          <div className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-64 overflow-y-auto rounded-lg bg-surface p-1 shadow-pop">
            {mention.items.length === 0 ? (
              <p className="px-2.5 py-2 text-sm text-text-2">{mention.note}</p>
            ) : (
              <ul id={`${id}-mentions`} role="listbox" aria-label={t.mentions} className="m-0 list-none p-0">
                {mention.items.map((item, i) => (
                  <li
                    key={item.path}
                    id={`${id}-m${i}`}
                    role="option"
                    aria-selected={i === mention.active}
                    // Before the field loses the focus and with it the place of the cursor.
                    onPointerDown={(e) => {
                      e.preventDefault();
                      pick(item);
                    }}
                    className={cn(
                      "flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 text-sm hover:bg-hover touch:min-h-tap",
                      i === mention.active && "bg-hover",
                    )}
                  >
                    <span className="truncate">{item.title}</span>
                    <span className="flex-none text-xs text-text-2">
                      {item.kind === "blog" ? t.mentionBlog : t.mentionSocial}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        <div className="grid gap-1 rounded-panel border border-input-border bg-surface p-2 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1 has-[textarea:focus-visible]:outline-focus">
          <label htmlFor={`${id}-text`} className="sr-only">
            {t.message}
          </label>
          <textarea
            id={`${id}-text`}
            ref={field}
            rows={1}
            value={draft.text}
            placeholder={t.placeholder}
            aria-describedby={`${id}-note`}
            aria-autocomplete="list"
            aria-controls={mention.items.length > 0 ? `${id}-mentions` : undefined}
            aria-activedescendant={mention.items.length > 0 ? `${id}-m${mention.active}` : undefined}
            onChange={(e) => {
              setDraft({ ...draft, text: e.target.value });
              mention.read();
            }}
            onSelect={mention.read}
            onBlur={mention.close}
            onKeyDown={onKeyDown}
            className="field-sizing-content max-h-48 min-h-9 w-full resize-none border-0 bg-transparent px-2 py-1.5 text-sm text-text outline-none placeholder:text-text-2 touch:text-base"
          />
          <div className="flex items-center gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t.more}
                className="grid size-8 flex-none place-items-center rounded-full text-text-2 hover:bg-hover hover:text-text touch:size-tap"
              >
                <PlusIcon size={18} />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                side="top"
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                <DropdownMenuItem onSelect={startMention}>{t.mention}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <div className="mr-auto min-w-0">
              <ModelPicker ai={ai} />
            </div>
            {working && !text ? (
              <button
                key="stop"
                type="button"
                aria-label={t.stop}
                onClick={(e) => {
                  // The second click of a double click on Send.
                  if (e.detail > 1) return;
                  conversation.stop();
                  toField();
                }}
                className="grid size-8 flex-none place-items-center rounded-full bg-primary text-on-primary hover:bg-primary-hover touch:size-tap"
              >
                <StopIcon size={16} />
              </button>
            ) : (
              <button
                key="send"
                type="button"
                aria-label={t.send}
                disabled={!ready}
                onClick={send}
                className="grid size-8 flex-none place-items-center rounded-full bg-primary text-on-primary hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-neutral-bg disabled:text-text-2 touch:size-tap"
              >
                <ArrowUpIcon size={18} />
              </button>
            )}
          </div>
        </div>
      </div>
      {tooLong ? (
        <p role="alert" className="px-2 text-xs font-medium text-crit">
          {t.tooLong(ASSISTANT_LIMITS.textChars)}
        </p>
      ) : null}
      {ai.error ? (
        <p role="alert" className="px-2 text-xs font-medium text-crit">
          {aiText.modelNotSaved(ai.error)}
        </p>
      ) : null}
      <p id={`${id}-note`} className="px-2 text-xs text-text-2">
        {note}
      </p>
    </div>
  );
}

/** Posts that match what is typed after "@". */
function useMentions(text: string, field: RefObject<HTMLTextAreaElement | null>) {
  const [at, setAt] = useState<ReturnType<typeof mentionAt>>(null);
  const [found, setFound] = useState<{ search: string; items: MentionItem[] } | null>(null);
  const [active, setActive] = useState(0);
  const search = at?.search ?? null;
  const asked = useRef<string | null>(null);

  useEffect(() => {
    asked.current = search;
    if (search === null) return;
    const timer = setTimeout(
      async () => {
        const result = await call<{ items: MentionItem[] }>(
          `mentions?q=${encodeURIComponent(search.trim())}`,
        );
        if (asked.current !== search) return;
        setFound({ search, items: result.ok ? result.data.items : [] });
        setActive(0);
      },
      search ? SEARCH_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [search]);

  // After a word that matches nothing, the text just goes on.
  const nothing = found?.search === search && found?.items.length === 0;
  const over = nothing && /\s/.test(search ?? "");
  return {
    at: over ? null : at,
    items: at && !over && found ? found.items : [],
    note: nothing ? t.mentionNone : t.mentionLoading,
    active,
    move: (step: number) =>
      setActive((i) => (found ? (i + step + found.items.length) % found.items.length : 0)),
    read() {
      const el = field.current;
      const next = el ? mentionAt(el.value || text, el.selectionStart) : null;
      setAt((now) => (now?.from === next?.from && now?.search === next?.search ? now : next));
    },
    close: () => setAt(null),
  };
}
