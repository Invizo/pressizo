"use client";

import type { AiUse } from "@studio/core/ai/catalogue";
import type { ChangeView } from "@studio/core/assistant/types";
import { SidePanelIcon, Tooltip } from "@studio/ui";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { assistantText as t } from "../../lib/assistant-text";
import { useAiChoice, type AiChoice } from "../ai/use-ai-choice";
import { Composer, roundButton } from "./composer";
import { AssistantPanel } from "./panel";
import { useAttachments, type Attachments } from "./use-attachments";
import { NOTHING, useConversation, type ConversationControl, type Outgoing } from "./use-conversation";
import { TOUCH, useMedia } from "./use-media";

/** What is typed and not sent yet. It stays while the panel is closed or the person changes the page. */
export type Draft = Outgoing;

export type Assistant = {
  ai: AiChoice;
  csrfToken: string;
  timeZone: string;
  visibleHrefs: string[];
  conversation: ConversationControl;
  isOpen: boolean;
  byHand: boolean;
  expanded: boolean;
  draft: Draft;
  setDraft: (draft: Draft) => void;
  attachments: Attachments;
  open: () => void;
  close: () => void;
  setExpanded: (expanded: boolean) => void;
  /** Sends a message and shows the panel. */
  ask: (message: Outgoing) => void;
};

const Context = createContext<Assistant | null>(null);
/** Null for a person who may not use AI writing help, and while a role is previewed. */
export const useAssistant = () => useContext(Context);

/** `goOn` and `queue` only live through the reload that shows a changed post. */
type Kept = {
  open?: boolean;
  expanded?: boolean;
  chat?: string;
  draft?: Draft;
  goOn?: boolean;
  queue?: Outgoing[];
};
const KEY = "studio-assistant";
const readKept = (): Kept => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Kept;
  } catch {
    return {};
  }
};

export function AssistantProvider({
  use,
  csrfToken,
  timeZone,
  visibleHrefs,
  canUpload,
  children,
}: {
  use: AiUse | null;
  csrfToken: string;
  timeZone: string;
  visibleHrefs: string[];
  /** May add images and videos to Files. */
  canUpload: boolean;
  children: ReactNode;
}) {
  return use ? (
    <Provider
      use={use}
      csrfToken={csrfToken}
      timeZone={timeZone}
      visibleHrefs={visibleHrefs}
      canUpload={canUpload}
    >
      {children}
    </Provider>
  ) : (
    <>{children}</>
  );
}

function Provider({
  use,
  csrfToken,
  timeZone,
  visibleHrefs,
  canUpload,
  children,
}: {
  use: AiUse;
  csrfToken: string;
  timeZone: string;
  visibleHrefs: string[];
  /** May add images and videos to Files. */
  canUpload: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const ai = useAiChoice(csrfToken, use)!;
  const [isOpen, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<Draft>(NOTHING);
  const [restored, setRestored] = useState(false);
  /** Whether the person has just opened it. A panel that comes back with the page leaves the focus alone. */
  const [byHand, setByHand] = useState(false);
  const queue = useRef<Outgoing[]>([]);

  /** The blog editor holds its own copy of the post, so it is loaded again after a change to that post. */
  const onApplied = useCallback(
    (changes: ChangeView[]) => {
      const editing = /^\/posts\/[0-9a-f-]{36}$/.exec(window.location.pathname)?.[0];
      if (editing && changes.some((c) => c.link === editing)) {
        sessionStorage.setItem(
          KEY,
          JSON.stringify({ ...readKept(), goOn: true, queue: queue.current } satisfies Kept),
        );
        window.location.reload();
        return true;
      }
      router.refresh();
      return false;
    },
    [router],
  );
  const conversation = useConversation({
    csrfToken,
    ai,
    onApplied,
    onRefused: (message) => setDraft((now) => (now.text.trim() || now.files.length > 0 ? now : message)),
  });

  const attachments = useAttachments({ csrfToken, canUpload, files: draft.files, setDraft });

  queue.current = conversation.queue;

  // The panel is as it was before a full load of the page, in this tab only.
  const { open: openChat } = conversation;
  useEffect(() => {
    const kept = readKept();
    setOpen(kept.open === true);
    setExpanded(kept.expanded === true);
    // Kept by an earlier version, a message has no list of files.
    if (kept.draft) setDraft({ ...NOTHING, ...kept.draft });
    const queue = (kept.queue ?? []).map((message) => ({ ...NOTHING, ...message }));
    if (kept.chat) void openChat(kept.chat, { goOn: kept.goOn === true, queue });
    setRestored(true);
  }, []);
  const chatId = conversation.chat?.id;
  const { loading } = conversation;
  useEffect(() => {
    if (!restored || loading) return;
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ open: isOpen, expanded, draft, ...(chatId ? { chat: chatId } : {}) } satisfies Kept),
    );
  }, [restored, loading, isOpen, expanded, draft, chatId]);

  const value: Assistant = {
    ai,
    csrfToken,
    timeZone,
    visibleHrefs,
    conversation,
    isOpen,
    byHand,
    expanded,
    draft,
    setDraft,
    attachments,
    open: () => {
      setByHand(true);
      setOpen(true);
    },
    close: () => {
      setOpen(false);
      setExpanded(false);
    },
    setExpanded,
    ask: (message) => {
      setByHand(true);
      setOpen(true);
      conversation.send(message);
    },
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * The closed assistant: a field at the foot of the page. It takes room there, so it never lies on the last button. What
 * is sent from it opens the panel. On a touch screen it is one button, because the chat fills the screen there anyway.
 */
export function AssistantField() {
  const assistant = useAssistant();
  const pathname = usePathname();
  const touch = useMedia(TOUCH);
  const field = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const isOpen = assistant?.isOpen;
  const was = useRef(isOpen);
  useEffect(() => {
    // Only when the closed panel had it. After a link in the chat the new page has the focus.
    if (was.current && !isOpen && document.activeElement === document.body)
      button.current?.focus({ preventScroll: true });
    was.current = isOpen;
  }, [isOpen]);
  if (!assistant || assistant.isOpen || pathname === "/") return null;
  const { ai, conversation, draft } = assistant;
  const waiting = conversation.next === "decide";
  const typing = !touch && ai.provider !== null && ai.model !== null && !conversation.working && !waiting;
  return (
    <div
      data-assistant-field
      className="pointer-events-none sticky bottom-0 z-30 flex justify-center px-3 pb-4 pt-2 print:hidden touch:[:root:has(#main_:is(input,textarea,[contenteditable=true]):focus)_&]:overflow-clip"
    >
      {typing ? (
        <div role="group" aria-label={t.homeLabel} className="pointer-events-auto w-full max-w-lg">
          <Composer
            assistant={assistant}
            field={field}
            onSend={assistant.ask}
            bar={
              <Tooltip content={t.openPanel}>
                <button
                  ref={button}
                  type="button"
                  data-assistant-open
                  aria-label={t.openPanel}
                  onClick={assistant.open}
                  className={roundButton}
                >
                  <SidePanelIcon size={18} />
                </button>
              </Tooltip>
            }
          />
        </div>
      ) : (
        /* On a touch screen it makes room while somebody types. It comes back a moment after the tap that ended the typing,
          or it would take that tap from the button under it. It moves away instead of disappearing, so Tab still finds it. */
        <button
          ref={button}
          type="button"
          data-assistant-open
          onClick={assistant.open}
          className="pointer-events-auto flex h-12 w-full max-w-lg items-center gap-3 rounded-panel bg-surface pl-5 pr-4 text-left text-sm text-text-2 shadow-field transition-[background-color,color,translate] duration-(--motion-fast) hover:bg-hover hover:text-text motion-reduce:duration-0 touch:delay-300 touch:[:root:has(#main_:is(input,textarea,[contenteditable=true]):focus)_&]:translate-y-[200%] touch:[:root:has(#main_:is(input,textarea,[contenteditable=true]):focus)_&]:delay-0"
        >
          <span className="min-w-0 flex-1 truncate">
            {conversation.working
              ? t.working
              : waiting
                ? t.waiting
                : draft.text.trim() || conversation.chat?.title || t.open}
          </span>
          <SidePanelIcon size={18} className="flex-none" />
        </button>
      )}
    </div>
  );
}

/** The panel's place in the shell: beside the page. */
export function AssistantPlace() {
  const assistant = useAssistant();
  return assistant?.isOpen ? <AssistantPanel assistant={assistant} /> : null;
}
