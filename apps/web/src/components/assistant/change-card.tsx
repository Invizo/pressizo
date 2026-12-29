"use client";

import type { ChangeStatus, ChangeView } from "@studio/core/assistant/types";
import { Badge, Button, ChevronRightIcon, cn, type BadgeTone } from "@studio/ui";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { assistantText as t } from "../../lib/assistant-text";

type Decide = (ids: string[], decision: "apply" | "discard") => void;

const TONE: Record<ChangeStatus, BadgeTone> = {
  waiting: "warn",
  running: "info",
  done: "ok",
  failed: "crit",
  discarded: "neutral",
};

/** The kinds of change on a card with how many of each, in the order they come. */
export function kindsOf(changes: readonly ChangeView[]): { title: string; count: number }[] {
  const kinds: { title: string; count: number }[] = [];
  for (const { title } of changes) {
    const same = kinds.find((k) => k.title === title);
    if (same) same.count += 1;
    else kinds.push({ title, count: 1 });
  }
  return kinds;
}

/**
 * What the assistant wants to change. Nothing on it happens before the person applies it. One change opens filled in;
 * several start as a list by kind and are looked at one after the other, or applied together.
 */
export function ChangeCard({ changes, onDecide }: { changes: ChangeView[]; onDecide: Decide }) {
  const id = useId();
  const [reviewing, setReviewing] = useState(false);
  const waiting = changes.filter((c) => c.status === "waiting");
  const running = changes.some((c) => c.status === "running");
  const ids = waiting.map((c) => c.id);
  const [only] = changes;
  const single = changes.length === 1;
  const now = single ? only! : waiting[0];
  const open = single || (reviewing && now !== undefined);

  const card = useRef<HTMLElement>(null);
  // The buttons that were pressed are gone after a decision, so the card itself keeps the place of the keyboard.
  const decide: Decide = (chosen, decision) => {
    card.current?.focus({ preventScroll: true });
    onDecide(chosen, decision);
  };
  const reviewed = reviewing ? now?.id : undefined;
  useEffect(() => {
    if (reviewed) card.current?.scrollIntoView({ block: "nearest" });
  }, [reviewed]);

  return (
    <section
      ref={card}
      tabIndex={-1}
      aria-labelledby={`${id}-h`}
      className="scroll-mb-4 rounded-lg bg-surface shadow-control"
    >
      <div className="grid gap-0.5 border-b border-border px-3 py-2">
        <h3 id={`${id}-h`} className="text-sm font-strong">
          {waiting.length > 0 ? t.changes(waiting.length) : t.changesDone(changes.length)}
        </h3>
        {waiting.length > 0 ? <p className="text-xs text-text-2">{t.nothingYet}</p> : null}
      </div>
      {single ? null : waiting.length === 0 || running ? (
        <ul className="m-0 grid list-none divide-y divide-border p-0">
          {changes.map((c) => (
            <li key={c.id} className="p-3">
              <Heading change={c} />
              <Outcome change={c} />
            </li>
          ))}
        </ul>
      ) : reviewing ? null : (
        <ul className="m-0 grid list-none gap-1 px-3 py-2.5 text-sm">
          {kindsOf(waiting).map((k) => (
            <li key={k.title} className="flex justify-between gap-3">
              {k.title}
              <span className="tabular-nums text-text-2">{k.count}</span>
            </li>
          ))}
        </ul>
      )}
      {open && now && !(running && !single) ? (
        <div key={now.id} className="grid gap-2.5 p-3">
          {single ? null : (
            <p className="text-xs text-text-2">{t.changeLabel(changes.indexOf(now) + 1, changes.length)}</p>
          )}
          <Heading change={now} />
          <Values change={now} />
          <Outcome change={now} />
          {now.status === "waiting" && (now.access || now.public || now.destructive) ? (
            <p className="text-xs font-medium text-warn">
              {[now.access ? t.access : "", now.public ? t.public : "", now.destructive ? t.destructive : ""]
                .filter(Boolean)
                .join(" ")}
            </p>
          ) : null}
        </div>
      ) : null}
      {waiting.length === 0 || running ? null : (
        <div className="flex flex-wrap justify-end gap-2 border-t border-border p-2.5">
          {open && now ? (
            <>
              {waiting.length > 1 ? (
                <Button className="mr-auto" onClick={() => decide(ids, "apply")}>
                  {t.applyAll}
                </Button>
              ) : null}
              <Button onClick={() => decide([now.id], "discard")}>{t.discard}</Button>
              <Button variant="primary" onClick={() => decide([now.id], "apply")}>
                {t.apply}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => decide(ids, "discard")}>{t.discardAll}</Button>
              <Button onClick={() => decide(ids, "apply")}>{t.applyAll}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  card.current?.focus({ preventScroll: true });
                  setReviewing(true);
                }}
              >
                {t.review}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Heading({ change }: { change: ChangeView }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{change.title}</p>
        {change.item ? <p className="text-sm text-text-2 [overflow-wrap:anywhere]">{change.item}</p> : null}
      </div>
      {change.status === "waiting" ? null : (
        <Badge tone={TONE[change.status]} className="flex-none">
          {t.status[change.status]}
        </Badge>
      )}
    </div>
  );
}

/** What came of it: the way to the item, or why it did not work. */
function Outcome({ change }: { change: ChangeView }) {
  const pathname = usePathname();
  const post = useSearchParams().get("post");
  if (change.status === "failed")
    return (
      <p role="alert" className="mt-1 text-sm text-crit [overflow-wrap:anywhere]">
        {change.message}
      </p>
    );
  if (change.status !== "done" || !change.link) return null;
  // The composer keeps what is typed only on the screen, so it is not loaded again without the person.
  if (pathname === "/compose" && post && change.link === `/compose?post=${post}`)
    return (
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-1 w-fit text-left text-sm text-link underline underline-offset-2 hover:text-link-hover touch:min-h-tap"
      >
        {t.reloadPage}
      </button>
    );
  if (change.link === pathname) return null;
  return (
    <Link
      href={change.link}
      className="mt-1 inline-flex w-fit items-center gap-0.5 text-sm text-link hover:text-link-hover touch:min-h-tap"
    >
      {t.openItem}
      <ChevronRightIcon size={14} />
    </Link>
  );
}

const LONG = 160;

function Values({ change }: { change: ChangeView }) {
  const [original, setOriginal] = useState(false);
  const id = useId();
  if (change.fields.length === 0) return null;
  const replaces = change.fields.some((f) => f.before !== null);
  return (
    <div className="grid gap-2">
      <dl id={id} className="m-0 grid gap-2.5">
        {change.fields.map((f, i) => (
          // Two rows of a table can have the same name.
          <div key={i} className="grid gap-1">
            <dt className="text-xs font-medium text-text-2">{f.label}</dt>
            <Value text={f.after} label={f.label} />
            {original && f.before !== null ? (
              <Value text={f.before} label={`${f.label}, ${t.original}`} before />
            ) : null}
          </div>
        ))}
      </dl>
      {replaces ? (
        <button
          type="button"
          aria-expanded={original}
          aria-controls={id}
          onClick={() => setOriginal(!original)}
          className="w-fit text-sm text-link underline underline-offset-2 hover:text-link-hover touch:min-h-tap"
        >
          {original ? t.hideOriginal : t.showOriginal}
        </button>
      ) : null}
    </div>
  );
}

/** A long text scrolls in its own box, so the buttons stay near. */
function Value({ text, label, before = false }: { text: string; label: string; before?: boolean }) {
  const long = text.length > LONG || text.split("\n").length > 4;
  return (
    <dd
      {...(long ? { tabIndex: 0, role: "group", "aria-label": label } : {})}
      className={cn(
        "m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]",
        long && "max-h-56 overflow-y-auto rounded-md bg-surface-2 p-2.5 leading-6",
        before && "text-text-2",
      )}
    >
      {before ? <span className="text-xs font-medium">{t.original}: </span> : null}
      {text || t.emptyValue}
    </dd>
  );
}
