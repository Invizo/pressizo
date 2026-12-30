"use client";

import { AI_PROVIDERS } from "@studio/core/ai/catalogue";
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
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { aiText } from "../../lib/ai-text";
import { assistantText as t } from "../../lib/assistant-text";
import { ModelPicker } from "../ai/model-picker";
import type { Assistant } from "./assistant";
import { AttachmentList } from "./attachment-list";
import { call } from "./stream";
import { NOTHING, type Outgoing } from "./use-conversation";

export type MentionItem = Mention & { kind: keyof typeof KIND_NAMES };
const KIND_NAMES = {
  blog: t.mentionBlog,
  social: t.mentionSocial,
  doc: t.mentionDoc,
  project: t.mentionProject,
  task: t.mentionTask,
};
const SEARCH_MS = 200;

export const roundButton =
  "grid size-8 flex-none place-items-center rounded-full text-text-2 hover:bg-hover hover:text-text data-[state=open]:bg-hover touch:size-tap";

const nameOf = (message: Outgoing) => message.text || message.files.map((file) => file.name).join(", ");

/** The words after an "@" right before the cursor, or null when nobody is mentioning anything. */
export function mentionAt(text: string, caret: number): { from: number; search: string } | null {
  const match = /(?:^|[\s(])@([^@\n]{0,40})$/.exec(text.slice(0, caret));
  return match ? { from: caret - match[1]!.length - 1, search: match[1]! } : null;
}

/** The message field with its menu, the model, and the round button that sends or stops. */
export function Composer({
  assistant,
  field,
  bar,
  onSend,
}: {
  assistant: Assistant;
  field: RefObject<HTMLTextAreaElement | null>;
  /** Puts all in one row, with this at its end. */
  bar?: ReactNode;
  onSend: (message: Outgoing) => void;
}) {
  const { ai, draft, setDraft, attachments, conversation } = assistant;
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const { working, queue, next } = conversation;
  const text = draft.text.trim();
  const tooLong = text.length > ASSISTANT_LIMITS.textChars;
  const ready =
    (text !== "" || draft.files.length > 0) &&
    attachments.uploading.length === 0 &&
    !tooLong &&
    ai.model !== null &&
    !conversation.elsewhere;
  const mention = useMentions(draft.text, field);

  /** Send and Stop take each other's place, so the keyboard goes on in the field. Not on a phone: it would open. */
  function toField() {
    if (!window.matchMedia("(pointer: coarse)").matches) field.current?.focus({ preventScroll: true });
  }

  function send() {
    if (!ready) return;
    const mentions = draft.mentions.filter((m) => text.includes(`@${m.title}`));
    const { files } = draft;
    setDraft(NOTHING);
    attachments.sent();
    onSend({ text, mentions, files });
    toField();
  }

  function pick(item: MentionItem) {
    const at = mention.at;
    if (!at) return;
    const caret = at.from + item.title.length + 2;
    const rest = draft.text.slice(at.from + at.search.length + 1);
    setDraft({
      ...draft,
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

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...event.clipboardData.files];
    // A copied file also brings its name as text, and a copied part of a document a picture of itself.
    const words = event.clipboardData.getData("text/plain").trim();
    if (files.length === 0 || (words && !files.some((file) => words.includes(file.name)))) return;
    event.preventDefault();
    attachments.add(files);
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

  const uploadLabel = attachments.canUpload ? t.upload : t.uploadText;
  const problems = [
    tooLong ? t.tooLong(ASSISTANT_LIMITS.textChars) : null,
    attachments.problem,
    ai.error ? aiText.modelNotSaved(ai.error) : null,
  ].filter((problem) => problem !== null);

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={t.more} className={roundButton}>
        <PlusIcon size={18} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" onCloseAutoFocus={(event) => event.preventDefault()}>
        <DropdownMenuItem onSelect={() => picker.current?.click()}>{uploadLabel}</DropdownMenuItem>
        {attachments.canUpload ? (
          <DropdownMenuItem
            onSelect={() => {
              toField();
              void attachments.paste();
            }}
          >
            {t.pasteImage}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={startMention}>{t.mention}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const words = (
    <>
      <label htmlFor={`${id}-text`} className="sr-only">
        {t.message}
      </label>
      <textarea
        id={`${id}-text`}
        ref={field}
        rows={1}
        value={draft.text}
        placeholder={t.placeholder}
        aria-describedby={ai.model ? undefined : `${id}-note`}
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
        onPaste={onPaste}
        className={cn(
          "field-sizing-content max-h-48 w-full min-w-0 resize-none border-0 bg-transparent text-sm text-text outline-none placeholder:text-text-2 touch:text-base",
          bar ? "min-h-8 flex-1 px-1 py-1.5" : "min-h-10 px-2.5 py-2",
        )}
      />
    </>
  );
  const action =
    working && !text && draft.files.length === 0 ? (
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
    );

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
                <span className="text-text">{nameOf(message)}</span>
              </span>
              <button
                type="button"
                aria-label={t.unqueue(nameOf(message))}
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
                    <span className="flex-none text-xs text-text-2">{KIND_NAMES[item.kind]}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        <div
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(event) => {
            setDropping(false);
            if (event.dataTransfer.files.length === 0) return;
            event.preventDefault();
            attachments.add([...event.dataTransfer.files]);
          }}
          className={cn(
            "grid gap-1 rounded-panel p-2 shadow-field outline-input-border -outline-offset-1 has-[textarea:focus-visible]:outline-2",
            dropping ? "bg-hover outline-2" : "bg-surface",
          )}
        >
          <AttachmentList
            files={draft.files}
            uploading={attachments.uploading}
            onRemove={(i) => {
              attachments.remove(i);
              toField();
            }}
            onCancel={attachments.cancel}
            className="px-1 pt-1"
          />
          {problems.map((problem) => (
            <p key={problem} role="alert" className="px-2 pt-1 text-xs font-medium text-crit">
              {problem}
            </p>
          ))}
          {bar ? (
            <div className="flex items-end gap-1">
              {menu}
              {words}
              {action}
              <div className="ml-1 flex-none border-l border-border pl-2">{bar}</div>
            </div>
          ) : (
            <>
              {words}
              <div className="flex items-center gap-1">
                {menu}
                <div className="mr-auto min-w-0">
                  <ModelPicker
                    ai={ai}
                    quiet
                    note={
                      ai.provider && ai.model ? t.sees(AI_PROVIDERS[ai.provider].name, ai.team) : undefined
                    }
                  />
                </div>
                {action}
              </div>
            </>
          )}
        </div>
      </div>
      {ai.model ? null : (
        <p id={`${id}-note`} className="px-3 text-xs text-text-2">
          {ai.team ? aiText.teamModelNeeded : t.modelNeeded}
        </p>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        aria-label={uploadLabel}
        accept={attachments.accept}
        onChange={(event) => {
          attachments.add([...(event.target.files ?? [])]);
          // So that the same file can be chosen again after it was removed.
          event.target.value = "";
          toField();
        }}
      />
    </div>
  );
}

/** What matches the words typed after "@". */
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
