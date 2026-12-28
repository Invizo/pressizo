"use client";

import { AI_PROVIDERS } from "@studio/core/ai/catalogue";
import {
  buttonClasses,
  ChevronDownIcon,
  CloseIcon,
  cn,
  CollapseIcon,
  ComposeIcon,
  ExpandIcon,
  Tooltip,
} from "@studio/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { assistantText as t, suggestionsFor } from "../../lib/assistant-text";
import type { Assistant } from "./assistant";
import { Composer } from "./composer";
import { History } from "./history";
import { Thread } from "./thread";

const PHONE = "(max-width: 760px)";

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const read = () => setMatches(media.matches);
    read();
    media.addEventListener("change", read);
    return () => media.removeEventListener("change", read);
  }, [query]);
  return matches;
}

/** While the panel fills the window, the keyboard and screen readers must not reach the page under it. */
function useCover(panel: RefObject<HTMLElement | null>, covers: boolean) {
  useEffect(() => {
    if (!covers || !panel.current) return;
    const others = [...panel.current.parentElement!.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== panel.current,
    );
    others.forEach((el) => (el.inert = true));
    return () => others.forEach((el) => (el.inert = false));
  }, [panel, covers]);
}

/** On a phone the keyboard takes room from the window, and only this tells how much is left. */
function useKeyboardRoom(panel: RefObject<HTMLElement | null>, phone: boolean) {
  useEffect(() => {
    const view = window.visualViewport;
    const el = panel.current;
    if (!phone || !view || !el) return;
    const fit = () => {
      el.style.setProperty("--room", `${view.height}px`);
      el.style.setProperty("--from-top", `${view.offsetTop}px`);
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      el.style.removeProperty("--room");
      el.style.removeProperty("--from-top");
    };
  }, [panel, phone]);
}

/**
 * Beside the page where there is room for both, over it on a smaller window, and over all of it on a phone or when the
 * person expands it.
 */
export function AssistantPanel({ assistant }: { assistant: Assistant }) {
  const { conversation, expanded, setExpanded, close, ai } = assistant;
  const pathname = usePathname();
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [history, setHistory] = useState(false);
  const phone = useMedia(PHONE);
  useCover(panel, expanded || phone);
  useKeyboardRoom(panel, phone);

  // A link in the chat leads to a page: a panel that covers it makes room.
  const from = useRef(pathname);
  useEffect(() => {
    if (from.current === pathname) return;
    from.current = pathname;
    if (phone) close();
    else setExpanded(false);
  }, [pathname, phone, close, setExpanded]);

  const connected = ai.provider !== null;
  const focusField = () => field.current?.focus({ preventScroll: true });
  const { byHand } = assistant;
  useEffect(() => {
    if (!byHand) return;
    // Not on a phone, where the keyboard would cover half of the chat at once.
    if (!window.matchMedia("(pointer: coarse)").matches) field.current?.focus({ preventScroll: true });
    else panel.current?.focus({ preventScroll: true });
  }, []);

  function newChat() {
    conversation.clear();
    setHistory(false);
    requestAnimationFrame(focusField);
  }

  const title = history ? t.chats : (conversation.chat?.title ?? t.name);
  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={t.panel}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (history) setHistory(false);
        else if (expanded) setExpanded(false);
        else close();
      }}
      className={cn(
        "flex flex-col bg-nav text-text outline-none print:hidden",
        "phone:fixed phone:inset-x-0 phone:top-(--from-top,0px) phone:z-45 phone:h-(--room,100dvh)",
        expanded
          ? "desktop:fixed desktop:inset-0 desktop:z-45"
          : [
              "desktop:w-96 desktop:rounded-panel",
              "desktop:max-[1239px]:fixed desktop:max-[1239px]:inset-y-3 desktop:max-[1239px]:right-3 desktop:max-[1239px]:z-45 desktop:max-[1239px]:shadow-pop",
              "min-[1240px]:sticky min-[1240px]:top-3 min-[1240px]:z-40 min-[1240px]:my-3 min-[1240px]:mr-3 min-[1240px]:h-[calc(100dvh-1.5rem)] min-[1240px]:flex-none min-[1240px]:shadow-panel",
            ].join(" "),
      )}
    >
      <header className="flex flex-none items-center gap-0.5 border-b border-border py-2 pl-3 pr-2">
        <h2 className="mr-auto min-w-0">
          <button
            type="button"
            aria-expanded={history}
            onClick={() => setHistory(!history)}
            className="flex min-h-9 max-w-full items-center gap-1.5 rounded-md px-2 text-left font-display text-md font-strong hover:bg-hover touch:min-h-tap"
          >
            <span className="truncate">
              {title}
              <span className="sr-only">, {history ? t.backToChat : t.chats}</span>
            </span>
            <ChevronDownIcon size={14} className={cn("flex-none", history && "rotate-180")} />
          </button>
        </h2>
        <HeaderButton label={t.newChat} onClick={newChat}>
          <ComposeIcon size={18} />
        </HeaderButton>
        {phone ? null : (
          <HeaderButton label={expanded ? t.collapse : t.expand} onClick={() => setExpanded(!expanded)}>
            {expanded ? <CollapseIcon size={18} /> : <ExpandIcon size={18} />}
          </HeaderButton>
        )}
        <HeaderButton label={t.close} onClick={close}>
          <CloseIcon size={18} />
        </HeaderButton>
      </header>

      {history ? (
        <History
          csrfToken={assistant.csrfToken}
          timeZone={assistant.timeZone}
          current={conversation.chat?.id ?? null}
          onOpen={(chat) => {
            setHistory(false);
            void conversation.open(chat);
            requestAnimationFrame(focusField);
          }}
          onRenamed={conversation.renamed}
          onDeleted={(chat) => {
            if (chat === conversation.chat?.id) conversation.clear();
          }}
        />
      ) : !connected ? (
        <NoKey />
      ) : (
        <>
          <Thread
            conversation={conversation}
            empty={
              <Start
                headingId={`${id}-start`}
                suggestions={suggestionsFor(pathname, assistant.visibleHrefs)}
                onPick={(text) => {
                  if (!text.endsWith(" ") && ai.model) conversation.send({ text, mentions: [] });
                  else assistant.setDraft({ text, mentions: [] });
                  // A phone opens its keyboard only when there is something to add.
                  if (text.endsWith(" ") || !window.matchMedia("(pointer: coarse)").matches)
                    requestAnimationFrame(focusField);
                }}
              />
            }
          />
          <div className="mx-auto w-full max-w-[50rem] flex-none px-3 pb-3 phone:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Composer
              assistant={assistant}
              field={field}
              onSend={(message) => conversation.send(message)}
              note={ai.model ? t.sees(AI_PROVIDERS[ai.provider!].name) : t.modelNeeded}
            />
          </div>
        </>
      )}
    </aside>
  );
}

function HeaderButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="grid size-9 flex-none place-items-center rounded-md text-text-2 hover:bg-hover hover:text-text touch:size-tap"
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** An empty chat: what can be done here, to pick from. */
function Start({
  headingId,
  suggestions,
  onPick,
}: {
  headingId: string;
  suggestions: ReturnType<typeof suggestionsFor>;
  onPick: (text: string) => void;
}) {
  return (
    <div className="m-auto grid w-full max-w-md gap-4 py-6">
      <h3 id={headingId} className="px-1 font-display text-lg font-strong tracking-tight">
        {t.heading}
      </h3>
      <ul aria-labelledby={headingId} className="m-0 grid list-none gap-2 p-0">
        {suggestions.map((s) => (
          <li key={s.label}>
            <button
              type="button"
              onClick={() => onPick(s.text)}
              className="min-h-10 w-full rounded-lg bg-surface px-3 py-2 text-left text-sm shadow-control transition-colors duration-(--motion-fast) hover:bg-hover active:bg-pressed motion-reduce:transition-none touch:min-h-tap"
            >
              {s.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NoKey() {
  return (
    <div className="m-auto grid max-w-sm justify-items-start gap-3 p-6">
      <h3 className="font-display text-lg font-strong tracking-tight">{t.noKeyTitle}</h3>
      <p className="text-sm text-text-2">{t.noKeyBody}</p>
      <Link href="/settings#ai" className={buttonClasses("primary")}>
        {t.noKeyAction}
      </Link>
    </div>
  );
}
