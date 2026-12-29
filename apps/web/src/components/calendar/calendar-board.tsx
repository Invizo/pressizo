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
  TableIcon,
  TasksIcon,
  buttonClasses,
  controlClass,
} from "@studio/ui";
import { formatInZone } from "@studio/core/blog/time";
import type { NetworkId } from "@studio/networks/media-limits";
import { useRouter } from "next/navigation";
import { useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { calendarText as t } from "../../lib/calendar-text";
import { useReaderTime } from "../../lib/reader-time";
import { NetworkMark } from "../accounts/network-mark";
import { WritePostButton } from "../posts/write-post-button";

type OnDay = { id: string; title: string; day: string; canMove: boolean; href: string };
type PostItem = OnDay & {
  kind: "blog" | "social";
  time: string | null;
  status: "scheduled" | "published" | "waiting" | "failed";
  statusLabel: string;
  /** The apps it belongs to, or the websites a blog post is on. Empty: none. */
  apps: string;
  networks: { id: NetworkId; name: string }[];
};
/** A row of a table in Docs. It has a day and no time, and nothing goes out on it. */
type RowItem = OnDay & {
  kind: "row";
  table: { id: string; title: string };
  /** The column of the table its day is in. */
  column: string;
};
/** A task of a project, on the day it is due. */
type TaskItem = OnDay & {
  kind: "task";
  project: { id: string; name: string };
  person: string | null;
  done: boolean;
  late: boolean;
};
export type BoardItem = PostItem | RowItem | TaskItem;
const isPost = (item: BoardItem): item is PostItem => item.kind === "blog" || item.kind === "social";
/** What needs nothing more: a published post, a task that is done. */
const isOver = (item: BoardItem) =>
  isPost(item) ? item.status === "published" : "done" in item && item.done;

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
  isPost(item) && item.status === "failed"
    ? "bg-crit-bg hover:shadow-control"
    : `${raisedOn === "dim" ? "bg-surface" : "bg-surface-2"} shadow-card hover:bg-hover active:bg-pressed`;

/** Where a post goes, and when. The marks stand in for the names, which a screen reader still gets. */
function WhereAndWhen({ item, names }: { item: BoardItem; names: boolean }) {
  if (!isPost(item)) {
    const Icon = item.kind === "row" ? TableIcon : TasksIcon;
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-text-2">
        <Icon size={14} className="flex-none" />
        <span className="truncate">{item.kind === "row" ? item.table.title : item.project.name}</span>
        {isOver(item) ? <OverMark label={t.taskDone} /> : null}
      </span>
    );
  }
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
      {isOver(item) ? <OverMark label={item.statusLabel} /> : null}
    </span>
  );
}
const OverMark = ({ label }: { label: string }) => (
  <span className="ml-auto text-ok">
    <CheckIcon size={14} />
    <span className="sr-only">{label}</span>
  </span>
);

/** What waits for a person is said in words. */
function NeedsSomeone({ item }: { item: BoardItem }) {
  const late = item.kind === "task" && item.late;
  if (late || (isPost(item) && item.status === "failed"))
    return (
      <span className="flex items-center gap-1 text-xs font-medium text-crit">
        <AlertIcon size={13} />
        {isPost(item) ? item.statusLabel : t.taskLate}
      </span>
    );
  if (!isPost(item)) return null;
  if (item.status === "waiting")
    return <span className="text-xs font-medium text-warn">{item.statusLabel}</span>;
  return null;
}

const BADGE: Record<PostItem["status"], "info" | "ok" | "warn" | "crit"> = {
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
const titleOf = (item: BoardItem) => item.title || (isPost(item) ? t.noText : t.rowUntitled);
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
      const [path, method, body] =
        item.kind === "row"
          ? [`/api/marketing/docs/${item.id}/values`, "PATCH", { values: { [item.column]: day } }]
          : item.kind === "task"
            ? [`/api/work/tasks/${item.id}`, "PATCH", { fields: { dueOn: day }, was: { dueOn: item.day } }]
            : [`/api/calendar/${item.kind}/${item.id}/move`, "POST", time ? { day, time } : { day }];
      const res = await fetch(path, {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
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
        : (data.message ?? t.itemMoved(longDay(day)));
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

  /** A post cannot go out in the past. A row or a task can stand on any day. */
  const fits = (day: string) => day >= today || /^(row|task):/.test(dragging ?? "");
  const dropProps = (day: string) =>
    !dragging || !fits(day)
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
          className={`text-xs [overflow-wrap:anywhere] ${clamp} ${isOver(item) ? "text-text-2" : "text-text"}`}
        >
          {titleOf(item)}
        </span>{" "}
        <NeedsSomeone item={item} />
      </button>
    );
  }

  const canAdd = canSocial || blogApp !== null;
  const moving = (item: BoardItem): Moving => ({
    busy,
    notice: notice?.tone === "error" ? notice.text : null,
    onMove: async (day, time) => {
      if (await move(item, day, time)) setOpen(null);
    },
  });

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
                    : dim || (dragging && !fits(day))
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
                    <span className="text-text [overflow-wrap:anywhere]">{titleOf(i)}</span>{" "}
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
                <DialogContent title={titleOf(item)} description={undefined}>
                  {item.kind === "row" ? (
                    <PlainPanel
                      item={item}
                      icon={<TableIcon size={16} />}
                      from={{ href: `/docs/${item.table.id}`, name: item.table.title }}
                      text={{ open: t.rowOpen, move: t.rowMove, fixed: t.rowLocked }}
                      {...moving(item)}
                    />
                  ) : item.kind === "task" ? (
                    <PlainPanel
                      item={item}
                      icon={<TasksIcon size={16} />}
                      from={{ href: `/tasks/projects/${item.project.id}`, name: item.project.name }}
                      note={item.person ?? t.taskNobody}
                      text={{ open: t.taskOpen, move: t.taskMove, fixed: t.taskFixed }}
                      {...moving(item)}
                    />
                  ) : (
                    <PostPanel item={item} timeZone={timeZone} today={today} {...moving(item)} />
                  )}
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

type Moving = {
  busy: boolean;
  notice: string | null;
  onMove: (day: string, time?: string) => Promise<void>;
};

function MoveForm({
  day,
  onDay,
  min,
  busy,
  notice,
  action,
  onSubmit,
  children,
}: Pick<Moving, "busy" | "notice"> & {
  day: string;
  onDay: (day: string) => void;
  min?: string;
  action: string;
  onSubmit: () => void;
  children?: ReactNode;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="grid gap-2 border-t border-border pt-3"
      data-testid="calendar-move-form"
    >
      <h3 className="text-sm font-strong">{t.itemMoveHeading}</h3>
      <label className="grid gap-1 text-sm">
        {t.itemMoveDate}
        <input
          type="date"
          required
          min={min}
          value={day}
          onChange={(e) => onDay(e.target.value)}
          className={controlClass}
          data-testid="calendar-move-date"
        />
      </label>
      {children}
      {notice ? (
        <p role="alert" className="text-sm text-crit">
          {notice}
        </p>
      ) : null}
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? t.itemMoving : action}
      </Button>
    </form>
  );
}

/** What a row or a task shows: where it is from, its day, and a way to another day. */
function PlainPanel({
  item,
  icon,
  from,
  note,
  text,
  busy,
  notice,
  onMove,
}: Moving & {
  item: RowItem | TaskItem;
  icon: ReactNode;
  from: { href: string; name: string };
  note?: string;
  text: { open: string; move: string; fixed: string };
}) {
  const [day, setDay] = useState(item.day);
  return (
    <div className="grid gap-3">
      <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-text-2">
        {icon}
        <a href={from.href} className="text-link hover:underline touch:min-h-tap touch:py-3">
          {from.name}
        </a>
        <span>{longDay(item.day)}</span>
      </p>
      {note ? <p className="text-sm">{note}</p> : null}
      <a href={item.href} className={buttonClasses("default")}>
        {text.open}
      </a>
      {item.canMove ? (
        <MoveForm
          day={day}
          onDay={setDay}
          busy={busy}
          notice={notice}
          action={text.move}
          onSubmit={() => void onMove(day)}
        />
      ) : (
        <p className="border-t border-border pt-3 text-sm text-text-2">{text.fixed}</p>
      )}
    </div>
  );
}

function PostPanel({
  item,
  busy,
  timeZone,
  today,
  onMove,
  notice,
}: Moving & { item: PostItem; timeZone: string; today: string }) {
  const [day, setDay] = useState(item.day);
  const [time, setTime] = useState(item.time ?? "");
  const theirs = useReaderTime(item.time ? `${item.day}T${item.time}` : "", timeZone);
  // Said above already as long as nothing was changed in the form.
  const theirsAfter = useReaderTime(`${day}T${time}`, timeZone);
  const theirsMoved = day === item.day && time === (item.time ?? "") ? null : theirsAfter;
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
        <MoveForm
          day={day}
          onDay={setDay}
          min={today}
          busy={busy}
          notice={notice}
          action={t.itemMove}
          onSubmit={() => void onMove(day, time !== (item.time ?? "") ? time : undefined)}
        >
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
        </MoveForm>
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
