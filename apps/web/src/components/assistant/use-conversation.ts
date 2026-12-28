"use client";

import type { Attachment, ChangeView, ChatView, Mention } from "@studio/core/assistant/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { assistantText as t } from "../../lib/assistant-text";
import { handIn } from "../../lib/hand-in";
import type { AiChoice } from "../ai/use-ai-choice";
import {
  asked,
  brokeOff,
  decided,
  EMPTY,
  fromView,
  hasNews,
  received,
  type Conversation,
} from "./conversation";
import { call, sendMessage } from "./stream";

export type Outgoing = { text: string; mentions: Mention[]; files: Attachment[] };
export const NOTHING: Outgoing = { text: "", mentions: [], files: [] };

const BUSY_WAIT_MS = 500;
const BUSY_TRIES = 8;
const ELSEWHERE_MS = 3_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The page the person is on, with the parts of its address that say what is shown. */
const here = () =>
  `${window.location.pathname}${window.location.search}`.slice(0, 300).replace(/[\s"[\]]/g, "");

/**
 * One chat with the server: sending, going on, stopping, deciding, and messages that wait for the answer before them.
 * `onApplied` hears which changes were made and says whether the page is loaded again, which ends everything here.
 */
export function useConversation({
  csrfToken,
  ai,
  onApplied,
  onRefused,
}: {
  csrfToken: string;
  ai: AiChoice;
  onApplied: (changes: ChangeView[]) => boolean;
  /** The message was not taken; it goes back to the field. */
  onRefused: (message: Outgoing) => void;
}) {
  const [conversation, setConversation] = useState<Conversation>(EMPTY);
  const [queue, setQueue] = useState<Outgoing[]>([]);
  const [loading, setLoading] = useState(false);
  const now = useRef(conversation);
  const run = useRef(0);
  const stopper = useRef<AbortController | null>(null);

  const update = useCallback((change: (c: Conversation) => Conversation) => {
    now.current = change(now.current);
    setConversation(now.current);
  }, []);

  /** Leaves what is on the screen: an answer that is being written here ends. */
  const leave = useCallback(() => {
    run.current += 1;
    stopper.current?.abort();
    stopper.current = null;
    setQueue([]);
  }, []);
  useEffect(() => leave, [leave]);

  async function talk(message: Outgoing | null): Promise<void> {
    if (!ai.provider || !ai.model || now.current.working) return;
    const mine = ++run.current;
    const before = now.current;
    const stop = new AbortController();
    stopper.current = stop;
    let began = false;
    update((c) => asked(c, message));
    await handIn();
    let sent: Awaited<ReturnType<typeof sendMessage>>;
    for (let attempt = 1; ; attempt += 1) {
      if (mine !== run.current) return;
      sent = await sendMessage({
        csrfToken,
        signal: stop.signal,
        body: {
          ...(before.chat ? { chat: before.chat.id } : {}),
          ...(message
            ? {
                ...(message.text ? { text: message.text } : {}),
                mentions: message.mentions,
                files: message.files.map((f) =>
                  f.kind === "text" ? { name: f.name, text: f.text } : { id: f.id },
                ),
              }
            : {}),
          page: here(),
          provider: ai.provider,
          model: ai.model,
        },
        onLine: (line) => {
          began = true;
          if (mine === run.current) update((c) => received(c, line));
        },
      });
      // The server notices a stopped answer a moment later than the person.
      if (sent.ok || sent.code !== "busy" || attempt >= BUSY_TRIES) break;
      await pause(BUSY_WAIT_MS);
    }
    if (mine !== run.current || sent.ok) return;
    if (stop.signal.aborted) return update((c) => brokeOff(c, null));
    const { message: why } = sent;
    if (began) return update((c) => brokeOff(c, why));
    // Nothing was stored, so nothing stays on the screen either.
    update(() => ({ ...before, error: why }));
    if (message) onRefused(message);
  }

  /** Shows an earlier chat. `kept` is what the page held before it was loaded again. */
  async function open(id: string, kept?: { goOn: boolean; queue: Outgoing[] }): Promise<void> {
    leave();
    const mine = run.current;
    setLoading(true);
    const loaded = await call<ChatView>(`chats/${id}`);
    if (mine !== run.current) return;
    setLoading(false);
    if (!loaded.ok) {
      update(() => ({ ...EMPTY, error: loaded.status === 404 ? null : loaded.message }));
      return;
    }
    update(() => fromView(loaded.data));
    if (!kept) return;
    setQueue(kept.queue);
    if (kept.goOn && hasNews(now.current)) void talk(null);
  }

  // The answer in the other window ends some time; until then the chat is read again.
  const { elsewhere, chat } = conversation;
  useEffect(() => {
    if (!elsewhere || !chat) return;
    const timer = setInterval(async () => {
      const mine = run.current;
      const loaded = await call<ChatView>(`chats/${chat.id}`);
      if (mine === run.current && loaded.ok) update(() => fromView(loaded.data));
    }, ELSEWHERE_MS);
    return () => clearInterval(timer);
  }, [elsewhere, chat, update]);

  async function decide(ids: string[], decision: "apply" | "discard"): Promise<void> {
    const { chat: current, entries } = now.current;
    if (!current || now.current.working) return;
    const mine = run.current;
    const waiting = entries.flatMap((e) =>
      e.kind === "changes" ? e.changes.filter((c) => ids.includes(c.id) && c.status === "waiting") : [],
    );
    if (waiting.length === 0) return;
    const mark = (status: ChangeView["status"]) =>
      update((c) =>
        decided(
          c,
          waiting.map((w) => ({ ...w, status })),
          c.next,
        ),
      );
    update((c) => ({ ...c, error: null }));
    mark(decision === "apply" ? "running" : "discarded");
    if (decision === "apply") await handIn();
    const result = await call<{ changes: ChangeView[]; next: ChatView["next"] }>("changes", {
      csrfToken,
      method: "POST",
      body: { chat: current.id, ids: waiting.map((w) => w.id), decision },
    });
    if (mine !== run.current) return;
    if (!result.ok) {
      // The answer may have been lost after the work was done, so the server says how it stands.
      const loaded = await call<ChatView>(`chats/${current.id}`);
      if (mine !== run.current) return;
      if (loaded.ok) update(() => fromView(loaded.data));
      else mark("waiting");
      update((c) => ({ ...c, error: result.status === 0 ? t.decisionFailed : result.message }));
      return;
    }
    update((c) => decided(c, result.data.changes, result.data.next));
    const done = result.data.changes.filter((c) => c.status === "done");
    if (done.length > 0 && onApplied(done)) return;
    if (hasNews(now.current)) await talk(null);
  }

  // The next message goes out when the answer before it has ended.
  // After a stop or a plain "no" there is nothing more to wait for. After an error the person looks first.
  const { working, next, error } = conversation;
  const free = next === "write" || (next === "go_on" && !hasNews(conversation));
  const ready = free && !working && !elsewhere && !error && !loading;
  useEffect(() => {
    const [first, ...rest] = queue;
    if (!ready || !first) return;
    setQueue(rest);
    void talk(first);
    // Without talk: it reads the present state itself.
  }, [ready, queue]);

  return {
    ...conversation,
    loading,
    queue,
    send(message: Outgoing) {
      const deciding = now.current.entries.some(
        (e) => e.kind === "changes" && e.changes.some((c) => c.status === "running"),
      );
      if (now.current.working || deciding) setQueue((all) => [...all, message]);
      else void talk(message);
    },
    unqueue: (index: number) => setQueue((all) => all.filter((_, i) => i !== index)),
    goOn: () => void talk(null),
    stop: () => stopper.current?.abort(),
    decide: (ids: string[], decision: "apply" | "discard") => void decide(ids, decision),
    open,
    clear() {
      leave();
      setLoading(false);
      update(() => EMPTY);
    },
    renamed: (id: string, title: string) =>
      update((c) => (c.chat?.id === id ? { ...c, chat: { id, title } } : c)),
  };
}
export type ConversationControl = ReturnType<typeof useConversation>;
