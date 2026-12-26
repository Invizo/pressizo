"use client";

import { Badge, Button, EmptyState, buttonClasses } from "@studio/ui";
import { useId, useState } from "react";
import { queueText as t } from "../../lib/queue-text";
import { useReaderTime } from "../../lib/reader-time";
import { DraftsSection, type BoardDraft } from "./drafts-section";
import { QueueNotice, useQueueCall, type Call } from "./use-queue-call";

export type BoardItem = {
  postId: string;
  text: string;
  author: string;
  status: string;
  deliveryStatus: string;
  atLabel: string | null;
  atInput: string;
  attempts: number;
  note: string | null;
  otherAccounts: number;
};
export type BoardGroup = {
  id: string;
  networkName: string;
  name: string;
  handle: string | null;
  status: "connected" | "reconnect_needed";
  paused: boolean;
  slots: string[];
  ownSlots: boolean;
  items: BoardItem[];
};
export type BoardWaiting = {
  id: string;
  text: string;
  author: string;
  atLabel: string | null;
  atInput: string;
  accounts: string[];
};

type Props = {
  csrfToken: string;
  timeZone: string;
  canSchedule: boolean;
  canApprove: boolean;
  canAccounts: boolean;
  groups: BoardGroup[];
  waiting: BoardWaiting[];
  /** Null for a member who may not write social drafts: the list is left out. */
  drafts: BoardDraft[] | null;
};

const tone = (status: string) =>
  status === "failed" || status === "partly_failed" || status === "missed"
    ? "crit"
    : status === "waiting_approval"
      ? "warn"
      : status === "publishing"
        ? "info"
        : "neutral";

export function QueueBoard(props: Props) {
  const { csrfToken, timeZone, groups, waiting } = props;
  const { busy, notice, call } = useQueueCall(csrfToken);

  const empty = groups.length > 0 && groups.every((g) => g.items.length === 0) && waiting.length === 0;

  return (
    <div className="grid gap-6">
      <QueueNotice notice={notice} testId="queue-notice" />

      {props.canApprove ? (
        <section aria-labelledby="waiting-h" className="grid gap-3 rounded-lg bg-surface p-4 shadow-card">
          <div>
            <h2 id="waiting-h" className="text-md font-strong">
              {t.waitingHeading}
            </h2>
            <p className="text-sm text-text-2">{waiting.length === 0 ? t.waitingEmpty : t.waitingHelp}</p>
          </div>
          {waiting.length > 0 ? (
            <ul className="grid gap-3" data-testid="waiting-list">
              {waiting.map((w) => (
                <WaitingCard key={w.id} item={w} timeZone={timeZone} busy={busy} call={call} />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {groups.length === 0 ? (
        <EmptyState
          title={t.noAccountsTitle}
          description={props.canAccounts ? t.noAccountsBody : t.noAccountsOthers}
          action={
            props.canAccounts ? (
              <a href="/accounts" className={buttonClasses("default")}>
                {t.connectAccount}
              </a>
            ) : undefined
          }
        />
      ) : null}
      {empty ? <EmptyState title={t.emptyTitle} description={t.emptyBody} /> : null}

      {groups.map((g) => (
        <GroupSection key={g.id} group={g} {...props} busy={busy} call={call} />
      ))}

      {props.drafts ? <DraftsSection csrfToken={csrfToken} drafts={props.drafts} /> : null}
    </div>
  );
}

function WaitingCard({
  item,
  timeZone,
  busy,
  call,
}: {
  item: BoardWaiting;
  timeZone: string;
  busy: string | null;
  call: Call;
}) {
  const uid = useId();
  const [at, setAt] = useState(item.atInput);
  const theirTime = useReaderTime(at, timeZone);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState(false);
  const mine = busy !== null;
  return (
    <li className="grid gap-2 rounded-md bg-surface-2 p-3" data-testid="waiting-item">
      <p className="text-sm text-text [overflow-wrap:anywhere]">{item.text || t.noText}</p>
      <div className="grid gap-0.5 text-xs text-text-2">
        <p>{t.by(item.author || "unknown")}</p>
        <p>{item.accounts.join(", ")}</p>
        <p>{item.atLabel ?? t.noTime}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <label htmlFor={`${uid}-at`} className="text-xs text-text">
            {t.approveTimeLabel(timeZone)}
          </label>
          <input
            id={`${uid}-at`}
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
            aria-describedby={theirTime ? `${uid}-at-theirs` : undefined}
            className="min-h-11 rounded-md border border-input-border bg-surface px-3 text-sm text-text"
          />
          {theirTime ? (
            <p id={`${uid}-at-theirs`} className="text-xs text-text-2">
              {theirTime}
            </p>
          ) : null}
        </div>
        <Button
          variant="primary"
          disabled={mine}
          onClick={() =>
            void call(
              `approve-${item.id}`,
              "POST",
              `/api/social/posts/${item.id}/approve`,
              { at: at || undefined },
              t.done.approved,
            )
          }
        >
          {t.approve}
        </Button>
        <Button disabled={mine} onClick={() => setNoting((v) => !v)} aria-expanded={noting}>
          {t.sendBack}
        </Button>
      </div>
      {noting ? (
        <div className="grid gap-2">
          <label htmlFor={`${uid}-note`} className="text-xs text-text">
            {t.sendBackNote}
          </label>
          <textarea
            id={`${uid}-note`}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-invalid={noteError}
            className="rounded-md border border-input-border bg-surface px-3 py-2 text-sm text-text"
          />
          {noteError ? (
            <p role="alert" className="text-xs font-medium text-crit">
              {t.noteRequired}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="primary"
              disabled={mine}
              onClick={() => {
                if (!note.trim()) return setNoteError(true);
                setNoteError(false);
                void call(
                  `back-${item.id}`,
                  "POST",
                  `/api/social/posts/${item.id}/send-back`,
                  { note },
                  t.done.sentBack,
                );
              }}
            >
              {t.sendBackConfirm}
            </Button>
            <Button onClick={() => setNoting(false)}>{t.cancel}</Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function GroupSection({
  group: g,
  canSchedule,
  canAccounts,
  timeZone,
  csrfToken,
  busy,
  call,
}: Props & { group: BoardGroup; busy: string | null; call: Call }) {
  void csrfToken;
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [times, setTimes] = useState(g.slots.join(", "));
  const reconnect = g.status === "reconnect_needed";
  const disabled = busy !== null;
  return (
    <section
      aria-labelledby={`${uid}-h`}
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
      data-testid={`queue-${g.networkName.toLowerCase()}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={`${uid}-h`} className="flex-1 text-md font-strong [overflow-wrap:anywhere]">
          {g.networkName}: {g.name}
          {g.handle ? <span className="ml-2 text-sm font-normal text-text-2">{g.handle}</span> : null}
        </h2>
        {reconnect ? <Badge tone="crit">{t.needsReconnect}</Badge> : null}
        {g.paused ? <Badge tone="warn">{t.paused}</Badge> : null}
        {canAccounts && !reconnect ? (
          g.paused ? (
            <Button
              disabled={disabled}
              onClick={() =>
                void call(
                  `resume-${g.id}`,
                  "PATCH",
                  `/api/accounts/${g.id}/queue`,
                  { paused: false },
                  t.done.resumed(g.networkName),
                )
              }
            >
              {t.resume(g.networkName)}
            </Button>
          ) : (
            <Button
              disabled={disabled}
              onClick={() =>
                void call(
                  `pause-${g.id}`,
                  "PATCH",
                  `/api/accounts/${g.id}/queue`,
                  { paused: true },
                  t.done.paused(g.networkName),
                )
              }
            >
              {t.pause(g.networkName)}
            </Button>
          )
        ) : null}
      </div>
      {g.paused ? <p className="text-sm text-text-2">{t.pausedHelp}</p> : null}
      {reconnect ? (
        <p className="text-sm text-text-2">
          {t.reconnectHelp}{" "}
          {canAccounts ? (
            <a href="/accounts" className="inline-flex min-h-tap items-center text-link underline">
              {t.reconnectLink}
            </a>
          ) : null}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-sm text-text-2">
        <span>{t.postingTimes(g.slots.join(", "), !g.ownSlots)}</span>
        {canAccounts ? (
          <Button variant="plain" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
            {t.changeTimes}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div className="grid gap-2">
          <label htmlFor={`${uid}-times`} className="text-xs text-text">
            {t.timesLabel}
          </label>
          <input
            id={`${uid}-times`}
            value={times}
            onChange={(e) => setTimes(e.target.value)}
            aria-describedby={`${uid}-times-help`}
            className="min-h-11 rounded-md border border-input-border bg-surface px-3 text-sm text-text"
          />
          <p id={`${uid}-times-help`} className="text-xs text-text-2">
            {t.timesHelp}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={disabled}
              onClick={() =>
                void call(
                  `times-${g.id}`,
                  "PATCH",
                  `/api/accounts/${g.id}/slots`,
                  {
                    slots: times
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  },
                  t.done.times,
                ).then((ok) => ok && setEditing(false))
              }
            >
              {t.saveTimes}
            </Button>
            <Button
              disabled={disabled}
              onClick={() =>
                void call(
                  `times-${g.id}`,
                  "PATCH",
                  `/api/accounts/${g.id}/slots`,
                  { slots: null },
                  t.done.times,
                ).then((ok) => ok && setEditing(false))
              }
            >
              {t.useDefault}
            </Button>
          </div>
        </div>
      ) : null}
      {g.items.length === 0 ? (
        <p className="text-sm text-text-2">{t.emptyAccount}</p>
      ) : (
        <ul className="grid gap-2">
          {g.items.map((i) => (
            <ItemRow
              key={`${i.postId}`}
              item={i}
              canSchedule={canSchedule}
              timeZone={timeZone}
              busy={busy}
              call={call}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ItemRow({
  item: i,
  canSchedule,
  timeZone,
  busy,
  call,
}: {
  item: BoardItem;
  canSchedule: boolean;
  timeZone: string;
  busy: string | null;
  call: Call;
}) {
  const uid = useId();
  const [changing, setChanging] = useState(false);
  const [at, setAt] = useState(i.atInput);
  const theirTime = useReaderTime(at, timeZone);
  const movable = i.status === "queued" || i.status === "missed" || i.status === "waiting_approval";
  const disabled = busy !== null;
  const post = `/api/social/posts/${i.postId}`;
  async function edit() {
    const ok = await call(`edit-${i.postId}`, "POST", `${post}/to-drafts`, {}, t.done.drafts);
    if (ok) window.location.assign(`/compose?post=${i.postId}`);
  }
  return (
    <li className="grid gap-2 rounded-md bg-surface-2 p-3" data-testid="queue-item">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-text">{i.atLabel ?? t.noTime}</span>
        <Badge tone={tone(i.status)}>{t.statuses[i.status] ?? i.status}</Badge>
        {i.deliveryStatus === "paused" ? <Badge tone="warn">{t.deliveryPaused}</Badge> : null}
      </div>
      <p className="text-sm text-text [overflow-wrap:anywhere]">{i.text || t.noText}</p>
      <p className="text-xs text-text-2">
        {[
          i.author ? t.by(i.author) : "",
          i.otherAccounts > 0 ? t.alsoOn(i.otherAccounts) : "",
          i.attempts > 0 ? t.attempt(i.attempts) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {i.note ? <p className="text-xs text-text-2 [overflow-wrap:anywhere]">{i.note}</p> : null}
      <div className="flex flex-wrap gap-2">
        {movable ? (
          <>
            <Button disabled={disabled} aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
              {t.changeTime}
            </Button>
            {i.status !== "waiting_approval" ? (
              <Button disabled={disabled} onClick={() => void edit()} title={t.editHelp}>
                {t.edit}
              </Button>
            ) : null}
            {canSchedule && i.status !== "waiting_approval" ? (
              <Button
                disabled={disabled}
                onClick={() =>
                  void call(`now-${i.postId}`, "POST", `${post}/publish-now`, {}, t.done.published)
                }
              >
                {t.publishNow}
              </Button>
            ) : null}
            <Button
              disabled={disabled}
              onClick={() => void call(`drafts-${i.postId}`, "POST", `${post}/to-drafts`, {}, t.done.drafts)}
            >
              {t.toDrafts}
            </Button>
          </>
        ) : (
          <a
            href={`/compose?post=${i.postId}`}
            className="inline-flex min-h-7 items-center text-sm text-link underline touch:min-h-tap"
          >
            {t.openStatus}
          </a>
        )}
      </div>
      {changing ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1">
            <label htmlFor={`${uid}-at`} className="text-xs text-text">
              {t.timeLabel(timeZone)}
            </label>
            <input
              id={`${uid}-at`}
              type="datetime-local"
              value={at}
              onChange={(e) => setAt(e.target.value)}
              aria-describedby={theirTime ? `${uid}-at-theirs` : undefined}
              className="min-h-11 rounded-md border border-input-border bg-surface px-3 text-sm text-text"
            />
            {theirTime ? (
              <p id={`${uid}-at-theirs`} className="text-xs text-text-2">
                {theirTime}
              </p>
            ) : null}
          </div>
          <Button
            variant="primary"
            disabled={disabled}
            onClick={() =>
              void call(`time-${i.postId}`, "POST", `${post}/reschedule`, { at }, t.done.rescheduled).then(
                (ok) => ok && setChanging(false),
              )
            }
          >
            {t.saveTime}
          </Button>
          <Button
            disabled={disabled}
            onClick={() =>
              void call(
                `slot-${i.postId}`,
                "POST",
                `${post}/reschedule`,
                { slot: "next" },
                t.done.rescheduled,
              ).then((ok) => ok && setChanging(false))
            }
          >
            {t.nextSlot}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
