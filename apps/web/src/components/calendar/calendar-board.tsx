"use client";

import {
  AlertIcon,
  Badge,
  Button,
  CheckIcon,
  Dialog,
  DialogContent,
  PlusIcon,
  PostsIcon,
  buttonClasses,
  controlClass,
} from "@studio/ui";
import { formatInZone } from "@studio/core/blog/time";
import type { NetworkId } from "@studio/networks/media-limits";
import { useRouter } from "next/navigation";
import { useState, type CSSProperties, type DragEvent, type FormEvent } from "react";
import { calendarText as t } from "../../lib/calendar-text";
import { useReaderTime } from "../../lib/reader-time";
import { NetworkMark } from "../accounts/network-mark";
import { WritePostButton } from "../posts/write-post-button";

export type BoardItem = {
  kind: "blog" | "social";
  id: string;
  title: string;
  day: string;
  time: string | null;
  status: "scheduled" | "published" | "waiting" | "failed";
  statusLabel: string;
  /** The apps it belongs to, or the websites a blog post is on. Empty: none. */
  apps: string;
  networks: { id: NetworkId; name: string }[];
  canMove: boolean;
  href: string;
};

type Props = {
  csrfToken: string;
  view: "month" | "week";
  /** Every day shown, Monday first, yyyy-MM-dd. */
  days: string[];
  /** The month the cells belong to (yyyy-MM); days of other months are dimmed. Empty in week view. */
  month: string;
  today: string;
  items: BoardItem[];
  canSocial: boolean;
  /** The app a blog post started here begins in; null when the member may not write one. */
  blogApp: string | null;
  timeZone: string;
  filtered: boolean;
};

type Open =
  | { type: "day"; day: string }
  | { type: "item"; id: string; kind: BoardItem["kind"] }
  | { type: "add"; day: string }
  | null;

/** A post that failed is the one coloured block in the grid: it is the only one that will not go out by itself. */
const tile = (item: BoardItem, raisedOn: "surface" | "dim" = "surface") =>
  item.status === "failed"
    ? "bg-crit-bg hover:shadow-control"
    : `${raisedOn === "dim" ? "bg-surface" : "bg-surface-2"} shadow-card hover:bg-hover active:bg-pressed`;

/** Where a post goes, and when. The marks stand in for the names, which a screen reader still gets. */
function WhereAndWhen({ item, names }: { item: BoardItem; names: boolean }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-text-2">
      {item.kind === "blog" ? (
        <>
          <PostsIcon size={14} />
          <span className={names || !item.time ? "" : "sr-only"}>{t.blogPost}</span>
        </>
      ) : (
        item.networks.map((n) => (
          <span key={n.id} className="inline-flex items-center gap-1">
            <NetworkMark network={n.id} size={13} />
            <span className={names ? "" : "sr-only"}>{n.name}</span>
          </span>
        ))
      )}{" "}
      {item.time ? (
        <span
          className={`font-medium tabular-nums ${item.status === "published" ? "" : "text-text"} ${
            // On a narrow day the time takes the second line, so the tick stays beside the marks and not alone.
            names ? "order-first" : "@max-[7rem]:order-last @max-[7rem]:basis-full"
          }`}
        >
          {item.time}
        </span>
      ) : null}
      {item.status === "published" ? (
        <span className="ml-auto text-ok">
          <CheckIcon size={14} />
          <span className="sr-only">{item.statusLabel}</span>
        </span>
      ) : null}
    </span>
  );
}

/** The two states that wait for a person are said in words. */
function NeedsSomeone({ item }: { item: BoardItem }) {
  if (item.status === "failed")
    return (
      <span className="flex items-center gap-1 text-xs font-medium text-crit">
        <AlertIcon size={13} />
        {item.statusLabel}
      </span>
    );
  if (item.status === "waiting")
    return <span className="text-xs font-medium text-warn">{item.statusLabel}</span>;
  return null;
}

const BADGE: Record<BoardItem["status"], "info" | "ok" | "warn" | "crit"> = {
  scheduled: "info",
  published: "ok",
  waiting: "warn",
  failed: "crit",
};

/** "Wednesday 23 December" for a yyyy-MM-dd day, read at noon UTC so no zone shifts it. */
const longDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));
const shortWeekday = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );
const MAX_IN_MONTH_CELL = 3;
/**
 * The weeks share the height that is left under the toolbar (about 17rem), so a whole month fits a normal window.
 * A low window keeps 7rem a week and scrolls. On a phone a day is as tall as what is in it.
 */
const CELL_HEIGHT = {
  month: "sm:min-h-[max(7rem,calc((100dvh-17rem)/var(--weeks)))]",
  week: "sm:min-h-96",
};

export function CalendarBoard(props: Props) {
  const { csrfToken, view, days, month, today, items, canSocial, blogApp, timeZone } = props;
  const router = useRouter();
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const byDay = new Map<string, BoardItem[]>();
  for (const i of items) byDay.set(i.day, [...(byDay.get(i.day) ?? []), i]);
  const keyOf = (i: Pick<BoardItem, "kind" | "id">) => `${i.kind}:${i.id}`;
  const find = (kind: string, id: string) => items.find((i) => i.kind === kind && i.id === id) ?? null;

  /** One move request for both drag and keyboard. A refusal shows the server's reason and changes nothing. */
  async function move(item: BoardItem, day: string, time?: string): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/calendar/${item.kind}/${item.id}/move`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(time ? { day, time } : { day }),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        scheduledAt?: string;
      };
      if (!res.ok) {
        setNotice({ tone: "error", text: data.message ?? t.moveFailed });
        return false;
      }
      const text = data.scheduledAt
        ? t.itemMoved(formatInZone(new Date(data.scheduledAt), timeZone))
        : (data.message ?? t.itemMoved(day));
      setNotice({ tone: "ok", text });
      router.refresh();
      return true;
    } catch {
      setNotice({ tone: "error", text: t.unreachable });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function onDrop(e: DragEvent, day: string) {
    e.preventDefault();
    const id = dragging;
    setDragging(null);
    setOver(null);
    const item = items.find((i) => keyOf(i) === id);
    if (!item || item.day === day) return;
    void move(item, day);
  }

  const dropProps = (day: string) =>
    day < today || !dragging
      ? {}
      : {
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
            setOver(day);
          },
          onDragLeave: () => setOver((d) => (d === day ? null : d)),
          onDrop: (e: DragEvent) => onDrop(e, day),
        };

  function chip(item: BoardItem, onDay: number, dim: boolean) {
    // A quiet day has room for two lines of the post; a full one keeps to a line each, so the week stays its height.
    const clamp =
      view === "week" ? "line-clamp-4" : onDay > 2 ? "line-clamp-2 sm:line-clamp-1" : "line-clamp-2";
    return (
      <button
        key={keyOf(item)}
        type="button"
        data-testid="calendar-item"
        data-kind={item.kind}
        data-item-id={item.id}
        draggable={item.canMove}
        onDragStart={(e) => {
          setDragging(keyOf(item));
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", keyOf(item));
        }}
        onDragEnd={() => {
          setDragging(null);
          setOver(null);
        }}
        onClick={() => setOpen({ type: "item", kind: item.kind, id: item.id })}
        className={`grid min-h-11 w-full min-w-0 content-start gap-0.5 rounded-md px-2 py-1.5 text-left sm:min-h-0 ${tile(item, dim ? "dim" : "surface")} ${
          item.canMove ? "cursor-grab" : ""
        } ${dragging === keyOf(item) ? "opacity-50" : ""}`}
      >
        <WhereAndWhen item={item} names={false} />{" "}
        <span
          className={`text-xs [overflow-wrap:anywhere] ${clamp} ${item.status === "published" ? "text-text-2" : "text-text"}`}
        >
          {item.title || t.noText}
        </span>{" "}
        <NeedsSomeone item={item} />
      </button>
    );
  }

  const canAdd = canSocial || blogApp !== null;

  return (
    <div data-wide>
      <p
        role="status"
        aria-label={t.liveRegionLabel}
        data-testid="calendar-notice"
        className={
          notice
            ? `mb-3 rounded-md px-3 py-2 text-sm font-medium ${notice.tone === "ok" ? "bg-ok-bg text-ok" : "bg-crit-bg text-crit"}`
            : "sr-only"
        }
      >
        {notice?.text ?? ""}
      </p>
      {/* One sheet: the gaps between the cells are the lines, so the month reads as a page and not as 35 cards. */}
      <div className="overflow-hidden rounded-lg border border-border bg-border">
        {view === "month" ? (
          <div
            className="hidden grid-cols-7 gap-px border-b border-border bg-surface-2 text-xs font-medium text-text-2 sm:grid"
            aria-hidden="true"
          >
            {days.slice(0, 7).map((d) => (
              <div key={d} className="px-2.5 py-1.5">
                {shortWeekday(d)}
              </div>
            ))}
          </div>
        ) : null}

        <div
          className="grid grid-cols-1 gap-px sm:grid-cols-7"
          style={{ "--weeks": days.length / 7 } as CSSProperties}
          data-testid="calendar-grid"
        >
          {days.map((day) => {
            const list = byDay.get(day) ?? [];
            const dim = view === "month" && day.slice(0, 7) !== month;
            const past = day < today;
            const limit = view === "week" ? list.length : MAX_IN_MONTH_CELL;
            const shown = list.slice(0, limit);
            const hidden = list.length - shown.length;
            return (
              <div
                key={day}
                role="group"
                aria-label={`${longDay(day)}${list.length ? `, ${list.length} item${list.length === 1 ? "" : "s"}` : ""}`}
                data-day={day}
                data-testid="calendar-day"
                aria-current={day === today ? "date" : undefined}
                className={`${dim ? "hidden sm:grid" : "grid"} @container min-w-0 content-start gap-1 p-1.5 ${CELL_HEIGHT[view]} ${
                  over === day
                    ? "bg-hover outline-2 -outline-offset-2 outline-text"
                    : dim || (dragging && past)
                      ? "bg-surface-2"
                      : "bg-surface"
                }`}
                {...dropProps(day)}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="flex min-h-7 items-center gap-1 text-sm tabular-nums text-text-2">
                    <span className={view === "month" ? "pl-1 sm:hidden" : "pl-1"}>{shortWeekday(day)}</span>
                    <span
                      className={`grid h-6 min-w-6 place-items-center rounded-full px-1 ${
                        day === today
                          ? "bg-primary font-strong text-on-primary"
                          : past || dim
                            ? ""
                            : "font-medium text-text"
                      }`}
                    >
                      {Number(day.slice(8))}
                    </span>
                  </span>
                  {canAdd && !past ? (
                    <button
                      type="button"
                      data-testid="calendar-add"
                      aria-label={t.addOn(longDay(day))}
                      onClick={() => setOpen({ type: "add", day })}
                      className="grid size-7 place-items-center rounded-md text-text-2 hover:bg-hover [@media(pointer:coarse)]:size-11"
                    >
                      <PlusIcon size={14} />
                    </button>
                  ) : null}
                </div>
                {shown.map((i) => chip(i, list.length, dim))}
                {hidden > 0 ? (
                  <button
                    type="button"
                    data-testid="calendar-more"
                    aria-label={t.moreLabel(hidden, longDay(day))}
                    onClick={() => setOpen({ type: "day", day })}
                    className="min-h-11 rounded-md px-2 text-left text-xs font-medium text-text underline underline-offset-2 hover:bg-hover sm:min-h-7"
                  >
                    {t.more(hidden)}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <Dialog open={open !== null} onOpenChange={(o) => (o ? null : setOpen(null))}>
        {open?.type === "day" ? (
          <DialogContent
            title={longDay(open.day)}
            description={`${(byDay.get(open.day) ?? []).length} items on this day`}
          >
            <ul className="grid gap-2" data-testid="calendar-day-list">
              {(byDay.get(open.day) ?? []).map((i) => (
                <li key={keyOf(i)}>
                  <button
                    type="button"
                    onClick={() => setOpen({ type: "item", kind: i.kind, id: i.id })}
                    className={`grid w-full min-h-11 gap-0.5 rounded-md px-3 py-2 text-left text-sm ${tile(i)}`}
                  >
                    <WhereAndWhen item={i} names />{" "}
                    <span className="text-text [overflow-wrap:anywhere]">{i.title || t.noText}</span>{" "}
                    <NeedsSomeone item={i} />
                  </button>
                </li>
              ))}
            </ul>
          </DialogContent>
        ) : null}
        {open?.type === "item"
          ? (() => {
              const item = find(open.kind, open.id);
              if (!item) return null;
              return (
                <DialogContent title={item.title || t.noText} description={undefined}>
                  <ItemPanel
                    item={item}
                    busy={busy}
                    timeZone={timeZone}
                    today={today}
                    onMove={async (day, time) => {
                      if (await move(item, day, time)) setOpen(null);
                    }}
                    notice={notice?.tone === "error" ? notice.text : null}
                  />
                </DialogContent>
              );
            })()
          : null}
        {open?.type === "add" ? (
          <DialogContent title={t.addHeading(longDay(open.day))} description={t.addIntro}>
            {canAdd ? (
              <div className="flex flex-wrap gap-2">
                {canSocial ? (
                  <a href={`/compose?day=${open.day}`} className={buttonClasses("primary")}>
                    {t.addSocial}
                  </a>
                ) : null}
                {blogApp !== null ? (
                  <WritePostButton csrfToken={csrfToken} app={blogApp} day={open.day} label={t.addBlog} />
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-text-2">{t.addNone}</p>
            )}
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}

function ItemPanel({
  item,
  busy,
  timeZone,
  today,
  onMove,
  notice,
}: {
  item: BoardItem;
  busy: boolean;
  timeZone: string;
  today: string;
  onMove: (day: string, time?: string) => Promise<void>;
  notice: string | null;
}) {
  const [day, setDay] = useState(item.day);
  const [time, setTime] = useState(item.time ?? "");
  const theirs = useReaderTime(item.time ? `${item.day}T${item.time}` : "", timeZone);
  // Said above already as long as nothing was changed in the form.
  const theirsAfter = useReaderTime(`${day}T${time}`, timeZone);
  const theirsMoved = day === item.day && time === (item.time ?? "") ? null : theirsAfter;
  async function submit(e: FormEvent) {
    e.preventDefault();
    await onMove(day, time !== (item.time ?? "") ? time : undefined);
  }
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={BADGE[item.status]}>{item.statusLabel}</Badge>
        <Badge>{item.kind === "blog" ? t.blogPost : t.socialPost}</Badge>
        <span className="text-sm text-text-2">
          {longDay(item.day)}
          {item.time ? `, ${t.at(item.time)}` : ""}
        </span>
      </div>
      {theirs ? <p className="text-sm text-text-2">{theirs}</p> : null}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-2">
        {item.apps ? <span>{item.apps}</span> : null}
        {item.networks.map((n) => (
          <span key={n.id} className="inline-flex items-center gap-1.5">
            <NetworkMark network={n.id} />
            {n.name}
          </span>
        ))}
      </p>
      <p className="text-sm text-text [overflow-wrap:anywhere]">{item.title || t.noText}</p>
      <a href={item.href} className={buttonClasses("default")}>
        {t.itemOpen}
      </a>
      {item.canMove ? (
        <form
          onSubmit={submit}
          className="grid gap-2 border-t border-border pt-3"
          data-testid="calendar-move-form"
        >
          <h3 className="text-sm font-strong">{t.itemMoveHeading}</h3>
          <label className="grid gap-1 text-sm">
            {t.itemMoveDate}
            <input
              type="date"
              required
              min={today}
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className={controlClass}
              data-testid="calendar-move-date"
            />
          </label>
          <label className="grid gap-1 text-sm">
            {t.itemMoveTime(timeZone)}
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              aria-describedby={theirsMoved ? "calendar-move-theirs" : undefined}
              className={controlClass}
            />
          </label>
          {theirsMoved ? (
            <p id="calendar-move-theirs" className="text-xs text-text-2">
              {theirsMoved}
            </p>
          ) : null}
          <p className="text-xs text-text-2">{t.itemMoveHelp}</p>
          {notice ? (
            <p role="alert" className="text-sm text-crit">
              {notice}
            </p>
          ) : null}
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t.itemMoving : t.itemMove}
          </Button>
        </form>
      ) : (
        <p className="border-t border-border pt-3 text-sm text-text-2">
          {item.status === "published"
            ? t.itemFixed
            : item.status === "waiting"
              ? t.itemWaitingLocked
              : t.itemNoRight}
        </p>
      )}
    </div>
  );
}
