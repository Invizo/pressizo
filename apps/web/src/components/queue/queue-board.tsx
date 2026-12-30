"use client";

import type { NetworkId } from "@studio/networks/media-limits";
import type { ShareAnswer } from "@studio/networks/publishing/share";
import { Badge, Button, EmptyState, Input, Textarea, buttonClasses } from "@studio/ui";
import { useId, useState } from "react";
import { queueText as t } from "../../lib/queue-text";
import { useReaderTime } from "../../lib/reader-time";
import { NetworkMark } from "../accounts/network-mark";
import { ClientAnswers, ShareDialog } from "../compose/share-dialog";
import { DraftsSection, type BoardDraft } from "./drafts-section";
import { DuplicateButton } from "./duplicate-button";
import { PostMeta, type MetaAccount } from "./post-meta";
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
  network: NetworkId;
  networkName: string;
  name: string;
  handle: string | null;
  status: "connected" | "reconnect_needed";
  paused: boolean;
  /** The member may pause it and change its times, when their role allows that. */
  manageable: boolean;
  slots: string[];
  ownSlots: boolean;
  items: BoardItem[];
};
export type BoardWaiting = {
  id: string;
  text: string;
  /** Approving the post approves this too. */
  firstComment: string | null;
  author: string;
  atLabel: string | null;
  atInput: string;
  accounts: MetaAccount[];
  /** What clients said about it. */
  answers: ShareAnswer[];
};

/** Rows of one list, split by a line: a box around each would put a card in a card. */
const rows = "-mb-3 divide-y divide-border border-t border-border";

type Props = {
  csrfToken: string;
  timeZone: string;
  canSchedule: boolean;
  canApprove: boolean;
  canAccounts: boolean;
  /** The member may write social posts, so they may copy one and show one to a client. */
  canDraft: boolean;
  /** People outside can open this Studio's address. */
  publicAddress: boolean;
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
            <ul className={rows} data-testid="waiting-list">
              {waiting.map((w) => (
                <WaitingCard
                  key={w.id}
                  item={w}
                  timeZone={timeZone}
                  csrfToken={csrfToken}
                  canDraft={props.canDraft}
                  publicAddress={props.publicAddress}
                  busy={busy}
                  call={call}
                />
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
  csrfToken,
  canDraft,
  publicAddress,
  busy,
  call,
}: Pick<Props, "timeZone" | "csrfToken" | "canDraft" | "publicAddress"> & {
  item: BoardWaiting;
  busy: string | null;
  call: Call;
}) {
  const uid = useId();
  const [at, setAt] = useState(item.atInput);
  const theirTime = useReaderTime(at, timeZone);
  const [noting, setNoting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState(false);
  const mine = busy !== null;
  return (
    <li className="grid gap-3 py-4" data-testid="waiting-item">
      <div className="grid gap-1.5">
        <p className="max-w-[75ch] text-md text-text [overflow-wrap:anywhere]">{item.text || t.noText}</p>
        {item.firstComment ? (
          <p className="max-w-[75ch] whitespace-pre-wrap text-sm text-text [overflow-wrap:anywhere]">
            <span className="text-text-2">{t.firstComment}</span> {item.firstComment}
          </p>
        ) : null}
        <PostMeta
          accounts={item.accounts}
          facts={[item.atLabel ?? t.noTime, t.by(item.author || "unknown")]}
        />
      </div>
      <ClientAnswers answers={item.answers} timeZone={timeZone} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1 phone:w-full">
          <label htmlFor={`${uid}-at`} className="text-xs text-text">
            {t.approveTimeLabel(timeZone)}
          </label>
          <Input
            id={`${uid}-at`}
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
            aria-describedby={theirTime ? `${uid}-at-theirs` : undefined}
          />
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
        {canDraft ? (
          <>
            <Button disabled={mine} onClick={() => setSharing(true)}>
              {t.showToClient}
            </Button>
            <ShareDialog
              open={sharing}
              onOpenChange={setSharing}
              csrfToken={csrfToken}
              post={async () => item.id}
              openUntil={null}
              timeZone={timeZone}
              publicAddress={publicAddress}
            />
          </>
        ) : null}
        {theirTime ? (
          <p id={`${uid}-at-theirs`} className="basis-full text-xs text-text-2">
            {theirTime}
          </p>
        ) : null}
      </div>
      {noting ? (
        <div className="grid gap-2">
          <label htmlFor={`${uid}-note`} className="text-xs text-text">
            {t.sendBackNote}
          </label>
          <Textarea
            id={`${uid}-note`}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-invalid={noteError}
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
  canAccounts: mayAccounts,
  timeZone,
  csrfToken,
  canDraft,
  busy,
  call,
}: Props & { group: BoardGroup; busy: string | null; call: Call }) {
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const canAccounts = mayAccounts && g.manageable;
  const [times, setTimes] = useState(g.slots.join(", "));
  const reconnect = g.status === "reconnect_needed";
  const disabled = busy !== null;
  // One network can have several accounts, so the network's name alone does not say which queue is meant.
  const who = t.account(g.name, g.networkName);
  return (
    <section
      aria-labelledby={`${uid}-h`}
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
      data-testid={`queue-${g.networkName.toLowerCase()}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <NetworkMark network={g.network} size={18} />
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
              aria-label={t.resumeLabel(who)}
              onClick={() =>
                void call(
                  `resume-${g.id}`,
                  "PATCH",
                  `/api/accounts/${g.id}/queue`,
                  { paused: false },
                  t.done.resumed(who),
                )
              }
            >
              {t.resume}
            </Button>
          ) : (
            <Button
              disabled={disabled}
              aria-label={t.pauseLabel(who)}
              onClick={() =>
                void call(
                  `pause-${g.id}`,
                  "PATCH",
                  `/api/accounts/${g.id}/queue`,
                  { paused: true },
                  t.done.paused(who),
                )
              }
            >
              {t.pause}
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
          <Input
            id={`${uid}-times`}
            value={times}
            onChange={(e) => setTimes(e.target.value)}
            aria-describedby={`${uid}-times-help`}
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
        <ul className={rows}>
          {g.items.map((i) => (
            <ItemRow
              key={`${i.postId}`}
              item={i}
              canSchedule={canSchedule}
              canDraft={canDraft}
              csrfToken={csrfToken}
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
  canDraft,
  csrfToken,
  timeZone,
  busy,
  call,
}: Pick<Props, "canSchedule" | "canDraft" | "csrfToken" | "timeZone"> & {
  item: BoardItem;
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
    <li className="grid gap-2 py-4" data-testid="queue-item">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-text">{i.atLabel ?? t.noTime}</span>
        <Badge tone={tone(i.status)}>{t.statuses[i.status] ?? i.status}</Badge>
        {i.deliveryStatus === "paused" ? <Badge tone="warn">{t.deliveryPaused}</Badge> : null}
      </div>
      <p className="max-w-[75ch] text-md text-text [overflow-wrap:anywhere]">{i.text || t.noText}</p>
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
            className="inline-flex min-h-8 items-center text-sm text-link underline touch:min-h-tap"
          >
            {t.openStatus}
          </a>
        )}
        {canDraft ? <DuplicateButton csrfToken={csrfToken} postId={i.postId} /> : null}
      </div>
      {changing ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1 phone:w-full">
            <label htmlFor={`${uid}-at`} className="text-xs text-text">
              {t.timeLabel(timeZone)}
            </label>
            <Input
              id={`${uid}-at`}
              type="datetime-local"
              value={at}
              onChange={(e) => setAt(e.target.value)}
              aria-describedby={theirTime ? `${uid}-at-theirs` : undefined}
            />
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
          {theirTime ? (
            <p id={`${uid}-at-theirs`} className="basis-full text-xs text-text-2">
              {theirTime}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
