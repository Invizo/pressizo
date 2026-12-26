"use client";

import type { AiUse } from "@studio/core/ai/catalogue";
import type { PlanKind } from "@studio/core/plan/access";
import { monthName, monthOptions, monthTitle } from "@studio/core/plan/periods";
import { stageCounts } from "@studio/core/plan/stage";
import { Button, buttonClasses, EmptyState, Sheet, SheetContent } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type RefObject } from "react";
import { planText as t } from "../../lib/plan-text";
import { useAiChoice } from "../ai/use-ai-choice";
import { PageHeader } from "../page-header";
import type { DraftContext, SavedDraft } from "./draft-with-ai";
import { IdeaCard } from "./idea-card";
import type { IdeaEditorHandle } from "./idea-editor";
import { ideaBody, type IdeaDraft } from "./idea-fields";
import { ideaElement, NewIdea, OpenIdea, type Call, type Done, type IdeaItem } from "./idea-panel";
import { planHref, shownWith, type Shown } from "./plan-link";
import { PlanToolbar } from "./plan-toolbar";

type Props = {
  csrfToken: string;
  can: { blog: boolean; social: boolean };
  kinds: PlanKind[];
  drafting: DraftContext<AiUse | null>;
  apps: { slug: string; name: string }[];
  topics: string[];
  shown: Shown;
  /** The current day in the workspace time zone. */
  today: string;
  hasAny: boolean;
  plan: {
    months: { month: string; ideas: IdeaItem[] }[];
    unplanned: IdeaItem[];
    count: number;
    elsewhere: number;
  };
};

type Notice = { tone: "ok" | "warn" | "error"; text: string } | null;

const NOTICE_TONE = {
  ok: "bg-ok-bg text-ok",
  warn: "bg-warn-bg text-warn",
  error: "bg-crit-bg text-crit",
};

/**
 * Lets the four columns of the board reach the bottom of the window when they are short, so an empty column still
 * reads as a place to drop a card. The height is measured, never fixed: what lies above the board changes with the
 * filters, a notice and the width. Only the four-column layout gets it, and a full page keeps its own height.
 */
function useFillWindow(board: RefObject<HTMLDivElement | null>, on: boolean) {
  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const fit = () => {
      el.style.minHeight = "";
      if (!on || getComputedStyle(el).gridTemplateColumns.split(" ").length < 4) return;
      let below = 0;
      for (let n: HTMLElement | null = el.parentElement; n && n.tagName !== "BODY"; n = n.parentElement) {
        const css = getComputedStyle(n);
        below += parseFloat(css.paddingBottom) + parseFloat(css.borderBottomWidth);
      }
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.minHeight = `${Math.max(0, Math.floor(window.innerHeight - top - below))}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    if (el.parentElement) watch.observe(el.parentElement);
    window.addEventListener("resize", fit);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", fit);
      el.style.minHeight = "";
    };
  }, [board, on]);
}

export function IdeasBoard({
  csrfToken,
  can,
  kinds,
  drafting,
  apps,
  topics,
  shown,
  today,
  hasAny,
  plan,
}: Props) {
  const thisMonth = today.slice(0, 7);
  const uid = useId();
  const ai = useAiChoice(csrfToken, drafting.ai);
  const router = useRouter();
  const editor = useRef<IdeaEditorHandle>(null);
  const opener = useRef<HTMLElement | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const boardEl = useRef<HTMLDivElement>(null);
  useFillWindow(boardEl, shown.view === "board");
  // The side panel: closed, a new idea, or an idea of the plan opened.
  const [panel, setPanel] = useState<{ idea: string | null } | null>(null);
  const [edits, setEdits] = useState<Record<string, IdeaDraft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  // Why the new idea was not saved. It stands in the panel and goes away with the next change to the form.
  const [refusal, setRefusal] = useState("");
  // The idea saved or moved last is marked until the next action. When the plan on screen leaves it out, the notice
  // links to the view that has it.
  const [saved, setSaved] = useState<{ id: string; at: Shown; month: string; word: string } | null>(null);
  // A card moved to another column stays there while the plan is read again.
  const [moving, setMoving] = useState<{ id: string; to: string | null; plan: typeof plan } | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const seek = useRef<string | null>(null);
  const showLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (refreshing || !seek.current) return;
    const idea = document.getElementById(ideaElement(seek.current));
    seek.current = null;
    if (!idea) return showLink.current?.focus();
    idea.focus({ preventScroll: true });
    idea.scrollIntoView({ block: "nearest" });
  }, [plan, refreshing]);
  const [draft, setDraft] = useState<IdeaDraft>({
    text: "",
    kind: shown.kind || "both",
    app: shown.app,
    month: "",
    day: "",
    topics: "",
    skill: "",
  });
  const set = (patch: Partial<IdeaDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setRefusal("");
  };

  const call: Call = async (
    key,
    method,
    path,
    body,
    refused = (text) => setNotice({ tone: "error", text }),
  ) => {
    setBusy(key);
    setNotice(null);
    setSaved(null);
    try {
      const res = await fetch(path, {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as SavedDraft & { message?: string };
      if (!res.ok) {
        refused(data.message ?? t.failed);
        return null;
      }
      return data;
    } catch {
      refused(t.noNetwork);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const remember = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!draft.text.trim()) return setRefusal(t.textNeeded);
    setRefusal("");
    const answer = await call("add", "POST", "/api/ideas", ideaBody(draft), setRefusal);
    if (!answer?.id) return;
    setNotice({ tone: "ok", text: draft.month ? t.savedFor(monthTitle(draft.month)) : t.saved });
    setSaved({ id: answer.id, at: shownWith(shown, draft), month: draft.month, word: t.justSaved });
    seek.current = answer.id;
    set({ text: "", topics: "", month: "", day: "" });
    setPanel(null);
    startRefresh(() => router.refresh());
  }

  function start(patch: Partial<IdeaDraft>) {
    setNotice(null);
    setSaved(null);
    setRefusal("");
    remember();
    set({ app: shown.app || draft.app, ...patch });
    setPanel({ idea: null });
  }

  function open(id: string, from: HTMLElement) {
    setNotice(null);
    setSaved(null);
    opener.current = from;
    setPanel({ idea: id });
  }

  async function move(i: IdeaItem, to: string | null) {
    if ((i.plannedFor?.slice(0, 7) ?? null) === to) return;
    setMoving({ id: i.id, to, plan });
    const answer = await call(`move-${i.id}`, "PATCH", `/api/ideas/${i.id}`, { plannedFor: to });
    if (!answer) return setMoving(null);
    const extra = [
      i.plannedFor && i.plannedFor.length > 7 ? t.dayDropped : "",
      i.postId || i.socialPostId ? t.postKeepsTime : "",
    ].filter(Boolean);
    setNotice({ tone: "ok", text: [t.moved(to && monthTitle(to)), ...extra].join(" ") });
    setSaved({
      id: i.id,
      at: { ...shown, month: to ?? shown.month },
      month: to ?? "",
      word: t.justMoved,
    });
    seek.current = i.id;
    startRefresh(() => router.refresh());
  }

  const done =
    (id: string): Done =>
    (text, tone = "ok", after) => {
      setPanel(null);
      setNotice({ tone, text });
      if (after?.deleted) {
        opener.current = newButton.current;
      } else {
        setSaved({
          id,
          at: after?.changed ? shownWith(shown, after.changed) : shown,
          month: after?.changed?.month ?? "",
          word: t.justSaved,
        });
        seek.current = id;
      }
      setEdits(({ [id]: _gone, ...rest }) => rest);
      startRefresh(() => router.refresh());
    };

  // Escape leaves the text editor first; a second Escape closes the panel.
  function leaveEditorFirst(e: KeyboardEvent) {
    const box = (e.target as HTMLElement | null)?.closest?.('[contenteditable="true"]');
    const stop = box?.closest("[data-editor]")?.querySelector<HTMLElement>("[data-editor-exit]");
    if (!stop) return;
    e.preventDefault();
    stop.focus();
  }

  const nothing = plan.count + plan.unplanned.length + plan.elsewhere === 0;
  const onScreen = [...plan.months.flatMap((m) => m.ideas), ...plan.unplanned];
  const opened = panel?.idea ? onScreen.find((i) => i.id === panel.idea) : undefined;
  const leftOut = saved && !refreshing && !onScreen.some((i) => i.id === saved.id) ? saved : null;
  const otherMonth = leftOut?.month && !plan.months.some((m) => m.month === leftOut.month);
  const total = plan.count + plan.unplanned.length;
  const mover = moving && moving.plan === plan ? moving : null;
  const shownAhead = plan.months.map((m) => m.month).filter((m) => m >= thisMonth);
  const moveMonths = monthOptions(thisMonth, ...shownAhead);

  /** The ideas of a column. The card being moved is already in its new one. */
  const inMonth = (month: string | null): IdeaItem[] => {
    const own = month ? (plan.months.find((m) => m.month === month)?.ideas ?? []) : plan.unplanned;
    if (!mover) return own;
    const kept = own.filter((i) => i.id !== mover.id);
    const card = onScreen.find((i) => i.id === mover.id);
    return card && mover.to === month ? [...kept, card] : kept;
  };

  const card = (i: IdeaItem) => (
    <IdeaCard
      key={i.id}
      idea={i}
      row={shown.view !== "board"}
      mark={i.id === saved?.id ? saved.word : null}
      months={moveMonths}
      disabled={busy !== null}
      dragging={dragged === i.id}
      onOpen={(from) => open(i.id, from)}
      onMove={(to) => move(i, to)}
      onDragStart={() => setDragged(i.id)}
      onDragEnd={() => {
        setDragged(null);
        setOver(null);
      }}
    />
  );

  const dragging = dragged ? onScreen.find((i) => i.id === dragged) : undefined;
  const mayDrop = (month: string | null) =>
    !!dragging &&
    (month === null || month >= thisMonth) &&
    (dragging.plannedFor?.slice(0, 7) ?? null) !== month;

  const groups: (string | null)[] = [null, ...plan.months.map((m) => m.month)];
  const heading = (month: string | null) => `${uid}-h-${month ?? "none"}`;
  const isNew = panel?.idea === null;

  return (
    <>
      <PageHeader title={t.title}>
        <Link href="/plan/skills" className={buttonClasses("default")}>
          {t.skillsLink}
        </Link>
        <Button
          ref={newButton}
          variant="primary"
          aria-haspopup="dialog"
          onClick={() => start({ month: "", day: "" })}
        >
          {t.newIdea}
        </Button>
      </PageHeader>
      <div data-wide className="@container grid gap-4">
        <p
          role={notice?.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          data-testid="plan-notice"
          className={
            notice
              ? `sticky top-16 z-20 rounded-md px-3 py-2 text-sm font-medium shadow-pop ${NOTICE_TONE[notice.tone]}`
              : "sr-only"
          }
        >
          {notice?.text ?? ""}
          {notice && leftOut ? (
            <>
              {" "}
              <Link
                ref={showLink}
                href={planHref(leftOut.at)}
                scroll={false}
                onClick={() => (seek.current = leftOut.id)}
                className="inline-flex items-center text-link underline touch:min-h-tap"
              >
                {otherMonth ? t.showMonth(monthTitle(leftOut.month)) : t.showUnfiltered}
              </Link>
            </>
          ) : null}
        </p>

        <section aria-labelledby={`${uid}-plan`} className="grid gap-3">
          <PlanToolbar
            shown={shown}
            thisMonth={thisMonth}
            apps={apps}
            topics={topics}
            showKind={can.social}
            total={total}
            stages={stageCounts(onScreen)}
            headingId={`${uid}-plan`}
          />

          {nothing ? (
            <EmptyState
              title={hasAny ? t.count(0) : t.emptyTitle}
              description={hasAny ? t.emptyFiltered : t.emptyBody}
            />
          ) : null}
          {plan.elsewhere > 0 ? (
            <p className="text-sm text-text-2" data-testid="plan-elsewhere">
              {t.elsewhere(plan.elsewhere)}
            </p>
          ) : null}

          {shown.view === "year" ? (
            <>
              <ol data-testid="plan-months" className="grid gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
                {plan.months.map(({ month, ideas }) => (
                  <li
                    key={month}
                    data-month={month}
                    className="grid content-start gap-2 rounded-lg bg-neutral-bg p-3"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-strong">
                        <Link
                          href={planHref({ ...shown, view: "board", month })}
                          scroll={false}
                          className="text-text underline-offset-2 hover:underline touch:inline-flex touch:min-h-tap touch:items-center"
                        >
                          {monthName(month)}
                        </Link>
                      </h3>
                      <span className="text-xs text-text-2">
                        <span aria-hidden="true">{ideas.length}</span>
                        <span className="sr-only">{t.count(ideas.length)}</span>
                      </span>
                    </div>
                    {ideas.length > 0 ? (
                      <ul className="grid gap-1">
                        {ideas.map((i) => (
                          <li
                            key={i.id}
                            id={ideaElement(i.id)}
                            tabIndex={-1}
                            data-testid="idea"
                            className="text-sm"
                          >
                            <button
                              type="button"
                              onClick={(e) => open(i.id, e.currentTarget)}
                              className="inline-flex min-h-7 w-full items-baseline justify-between gap-2 text-left text-text hover:underline touch:min-h-tap"
                            >
                              <span className="min-w-0 truncate">{i.title}</span>
                              <span className="shrink-0 text-xs text-text-2">{t.stages[i.stage]}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-text-2">{t.nothingPlanned}</p>
                    )}
                  </li>
                ))}
              </ol>
              {plan.unplanned.length > 0 ? (
                <Column
                  month={null}
                  headingId={heading(null)}
                  ideas={inMonth(null)}
                  card={card}
                  thisMonth={thisMonth}
                  over={over}
                  mayDrop={mayDrop}
                  setOver={setOver}
                  onDrop={() => dragging && move(dragging, null)}
                  onAdd={() => start({ month: "", day: "" })}
                  addLabel={t.addTo}
                />
              ) : null}
            </>
          ) : (
            <div
              ref={boardEl}
              data-testid="plan-months"
              className={`grid gap-3 ${shown.view === "board" ? "@2xl:grid-cols-2 @4xl:grid-cols-4" : ""}`}
            >
              {groups.map((month) => (
                <Column
                  key={month ?? "none"}
                  month={month}
                  headingId={heading(month)}
                  ideas={inMonth(month)}
                  card={card}
                  thisMonth={thisMonth}
                  over={over}
                  mayDrop={mayDrop}
                  setOver={setOver}
                  onDrop={() => dragging && move(dragging, month)}
                  onAdd={() => start({ month: month ?? "", day: "" })}
                  addLabel={month ? t.addToMonth(monthTitle(month)) : t.addTo}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <Sheet
        open={panel !== null && (isNew || !!opened)}
        onOpenChange={(o) => {
          if (!o) {
            setPanel(null);
            setRefusal("");
          }
        }}
      >
        <SheetContent
          side="right"
          title={isNew ? (draft.month ? t.newIdeaFor(monthTitle(draft.month)) : t.newIdea) : t.panelTitle}
          onEscapeKeyDown={leaveEditorFirst}
          onOpenAutoFocus={(e) => {
            if (!isNew) return;
            e.preventDefault();
            editor.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
        >
          {isNew ? (
            <NewIdea
              draft={draft}
              set={set}
              refusal={refusal}
              busy={busy}
              apps={apps}
              kinds={kinds}
              skills={drafting.skills}
              today={today}
              editor={editor}
              onSubmit={add}
            />
          ) : opened ? (
            <OpenIdea
              key={opened.id}
              idea={opened}
              can={can}
              kinds={kinds}
              drafting={{ ...drafting, ai }}
              apps={apps}
              today={today}
              busy={busy}
              call={call}
              edit={edits[opened.id] ?? null}
              setEdit={(d) =>
                setEdits(({ [opened.id]: _old, ...rest }) => (d ? { ...rest, [opened.id]: d } : rest))
              }
              onDone={done(opened.id)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}

/** One column of the board: Unscheduled or a month. A card dragged over it can be dropped there. */
function Column({
  month,
  headingId,
  ideas,
  card,
  thisMonth,
  over,
  mayDrop,
  setOver,
  onDrop,
  onAdd,
  addLabel,
}: {
  month: string | null;
  headingId: string;
  ideas: IdeaItem[];
  card: (i: IdeaItem) => React.ReactNode;
  thisMonth: string;
  over: string | null;
  mayDrop: (month: string | null) => boolean;
  setOver: (month: string | null) => void;
  onDrop: () => void;
  onAdd: () => void;
  addLabel: string;
}) {
  const key = month ?? "none";
  const past = month !== null && month < thisMonth;
  const zone = mayDrop(month);
  return (
    <section
      data-month={key}
      data-testid={month ? undefined : "plan-unplanned"}
      aria-labelledby={headingId}
      onDragOver={(e) => {
        if (!zone) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(key);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
      }}
      onDrop={(e) => {
        if (!zone) return;
        e.preventDefault();
        setOver(null);
        onDrop();
      }}
      className={`flex min-w-0 flex-col gap-2 rounded-lg bg-neutral-bg p-3 ${
        zone && over === key ? "outline outline-2 outline-focus" : ""
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={headingId} className="text-sm font-strong text-text">
          {month ? monthName(month) : t.unscheduled}
          {month === thisMonth ? (
            <span className="ml-2 text-xs font-medium text-link">{t.currentMonth}</span>
          ) : null}
        </h3>
        <span className="text-xs text-text-2">
          <span aria-hidden="true">{ideas.length}</span>
          <span className="sr-only">{t.count(ideas.length)}</span>
        </span>
      </div>
      {ideas.length > 0 ? (
        <ul className="grid gap-2">{ideas.map(card)}</ul>
      ) : past ? (
        <p className="text-sm text-text-2">{t.nothingPlanned}</p>
      ) : null}
      {past ? null : (
        <button
          type="button"
          onClick={onAdd}
          aria-label={addLabel}
          className="inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-text-2 px-3 text-sm text-text-2 hover:bg-hover hover:text-text active:bg-pressed focus-visible:outline-2 touch:min-h-tap"
        >
          <span aria-hidden="true">+</span>
          {t.addTo}
        </button>
      )}
    </section>
  );
}
