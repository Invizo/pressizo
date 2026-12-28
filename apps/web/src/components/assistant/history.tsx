"use client";

import type { ChatSummary } from "@studio/core/assistant/types";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  Input,
  LoadingState,
  MoreIcon,
} from "@studio/ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { assistantText as t } from "../../lib/assistant-text";
import { call } from "./stream";

const SEARCH_MS = 250;

/** The person's earlier chats, the last one first, with a search over names and what they wrote. */
export function History({
  csrfToken,
  timeZone,
  current,
  onOpen,
  onRenamed,
  onDeleted,
}: {
  csrfToken: string;
  timeZone: string;
  current: string | null;
  onOpen: (id: string) => void;
  onRenamed: (id: string, title: string) => void;
  onDeleted: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [asking, setAsking] = useState<{ what: "rename" | "delete"; chat: ChatSummary } | null>(null);
  const first = useRef(true);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      async () => {
        const result = await call<{ chats: ChatSummary[] }>(`chats?q=${encodeURIComponent(search)}`);
        if (!live) return;
        setError(result.ok ? null : `${t.listFailed} ${result.message}`);
        if (result.ok) setChats(result.data.chats);
      },
      first.current ? 0 : SEARCH_MS,
    );
    first.current = false;
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [search, round]);

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-3 px-3 py-3">
      <Input
        type="search"
        aria-label={t.search}
        placeholder={t.search}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {error ? (
        <div role="alert" className="grid justify-items-start gap-2 text-sm text-crit">
          {error}
          <Button onClick={() => setRound(round + 1)}>{t.tryAgain}</Button>
        </div>
      ) : chats === null ? (
        <LoadingState what="your chats" />
      ) : chats.length === 0 ? (
        <p className="px-1 text-sm text-text-2">{search.trim() ? t.noMatch : t.noChats}</p>
      ) : (
        <ul className="m-0 -mx-1 grid min-h-0 flex-1 list-none content-start gap-0.5 overflow-y-auto p-1">
          {chats.map((chat) => (
            <li
              key={chat.id}
              className={cn(
                "flex items-center gap-1 rounded-md hover:bg-hover",
                chat.id === current && "bg-nav-on",
              )}
            >
              <button
                type="button"
                aria-current={chat.id === current ? "true" : undefined}
                onClick={() => onOpen(chat.id)}
                className="grid min-h-11 min-w-0 flex-1 content-center rounded-md px-2.5 py-1.5 text-left"
              >
                <span className="truncate text-sm">{chat.title}</span>
                <time dateTime={chat.updatedAt} className="text-xs text-text-2">
                  {new Date(chat.updatedAt).toLocaleString("en-GB", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone,
                  })}
                </time>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={t.chatMenu(chat.title)}
                  className="mr-1 grid size-8 flex-none place-items-center rounded-md text-text-2 hover:bg-pressed hover:text-text touch:size-tap"
                >
                  <MoreIcon size={18} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setAsking({ what: "rename", chat })}>
                    {t.rename}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setAsking({ what: "delete", chat })}>
                    {t.delete}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}
      {chats?.length ? <p className="flex-none px-1 text-xs text-text-2">{t.kept}</p> : null}
      <Dialog open={asking !== null} onOpenChange={(open) => (open ? null : setAsking(null))}>
        {asking ? (
          <Ask
            {...asking}
            csrfToken={csrfToken}
            onDone={(title) => {
              if (title === null) onDeleted(asking.chat.id);
              else onRenamed(asking.chat.id, title);
              setAsking(null);
              setRound(round + 1);
            }}
            onCancel={() => setAsking(null)}
          />
        ) : null}
      </Dialog>
    </div>
  );
}

/** The question before a chat is renamed or deleted. `onDone` gets the new name, or null after deleting. */
function Ask({
  what,
  chat,
  csrfToken,
  onDone,
  onCancel,
}: {
  what: "rename" | "delete";
  chat: ChatSummary;
  csrfToken: string;
  onDone: (title: string | null) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(chat.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    const result = await call(`chats/${chat.id}`, {
      csrfToken,
      ...(what === "rename" ? { method: "PATCH", body: { title: name.trim() } } : { method: "DELETE" }),
    });
    setBusy(false);
    if (result.ok) onDone(what === "rename" ? name.trim() : null);
    else setError(result.message);
  }

  return what === "rename" ? (
    <DialogContent
      title={t.renameTitle}
      footer={
        <>
          <Button onClick={onCancel}>{t.cancel}</Button>
          <Button variant="primary" type="submit" form="assistant-rename" disabled={busy || !name.trim()}>
            {t.save}
          </Button>
        </>
      }
    >
      <form id="assistant-rename" onSubmit={(e) => void send(e)}>
        <Field id="assistant-chat-name" label={t.nameLabel} error={error}>
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </DialogContent>
  ) : (
    <DialogContent
      title={t.deleteTitle}
      description={t.deleteBody(chat.title)}
      footer={
        <>
          <Button onClick={onCancel}>{t.cancel}</Button>
          <Button variant="critical" disabled={busy} onClick={() => void send()}>
            {t.deleteConfirm}
          </Button>
        </>
      }
    >
      {error ? (
        <p role="alert" className="text-sm font-medium text-crit">
          {error}
        </p>
      ) : null}
    </DialogContent>
  );
}
