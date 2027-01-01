"use client";

import { NETWORK_NAMES } from "@studio/networks/media-limits";
import type { SocialListItem } from "@studio/networks/publishing/list";
import type { SocialSort } from "@studio/networks/publishing/tabs";
import {
  Badge,
  Button,
  ChevronDownIcon,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  MoreIcon,
  SelectorIcon,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  useToast,
  type BadgeTone,
} from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useReaderTime } from "../../lib/reader-time";
import { socialPostsText as t } from "../../lib/social-posts-text";
import { NetworkMark } from "../accounts/network-mark";
import { duplicatePost } from "../compose/share-dialog";
import { nextOrder, socialHref, type ShownSocial } from "./social-list-link";

type Status = SocialListItem["status"];
type Delivery = SocialListItem["deliveries"][number];

export type SocialRow = Pick<SocialListItem, "id" | "text" | "status" | "deliveries" | "can"> & {
  author: string;
  /** When it went out or is due, in the workspace's time zone. */
  at: string | null;
  /** The same for a field of a form. */
  atInput: string;
  updated: string;
  /** The address of a small picture of its first file. */
  picture: string | null;
  reactions: number | null;
  clicks: number | null;
  /** It is being sent or due, so its state changes within a minute. */
  moving: boolean;
};

const TONES: Record<Status, BadgeTone> = {
  draft: "neutral",
  waiting_approval: "warn",
  queued: "info",
  publishing: "info",
  published: "ok",
  partly_failed: "crit",
  failed: "crit",
  missed: "crit",
};
const REFRESH_MS = 10_000;
const broke = (d: Delivery) => d.status === "failed" || d.status === "missed";

/** The table measures its own width: below 42rem the accounts, the dates and the status stand under the text. */
const wide = "@max-4xl:hidden";
const middle = "@max-2xl:hidden";
const headHeight = "h-10 touch:h-12";

type Ask = { kind: "time" | "publish" | "delete"; row: SocialRow };

/** What an account says for itself, where it differs from the status of the post. */
function noteOf(row: SocialRow, d: Delivery): string | null {
  if (d.status === "paused") return t.deliveries.paused;
  const same = row.deliveries.every((other) => other.status === d.status);
  if (same || (d.status === "published" && d.url)) return null;
  return t.deliveries[d.status];
}

/** Where a post goes or went, with the way to it on each network. */
function PostedTo({ row }: { row: SocialRow }) {
  if (row.deliveries.length === 0) return <p className="text-sm text-text-2">{t.noAccount}</p>;
  return (
    <ul className="grid gap-1 text-sm">
      {row.deliveries.map((d) => {
        const note = noteOf(row, d);
        const network = NETWORK_NAMES[d.network];
        return (
          <li key={d.accountId} className="flex flex-wrap items-center gap-x-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <NetworkMark network={d.network} size={14} />
              <span className="[overflow-wrap:anywhere]">
                {d.name} <span className="sr-only">({network})</span>
              </span>
            </span>
            {note ? (
              <span className={cn("text-xs font-medium", broke(d) ? "text-crit" : "text-text-2")}>
                {note}
              </span>
            ) : null}
            {d.url ? (
              <a
                href={d.url}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t.viewPostOf(d.name, network)}
                className="inline-flex items-center text-xs text-link underline touch:min-h-tap"
              >
                {t.viewPost}
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Every social post the member may open. The text is the link, and the rest of a row helps the pointer only. What can
 * be done with a post stands in the menu at its end, by its status and the member's role; each route checks it again.
 */
export function SocialTable({
  rows,
  shown,
  csrfToken,
  timeZone,
  canApprove,
}: {
  rows: SocialRow[];
  shown: ShownSocial;
  csrfToken: string;
  timeZone: string;
  canApprove: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const acted = useRef(false);
  const theirTime = useReaderTime(at, timeZone);

  const moving = rows.some((r) => r.moving);
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [moving, router]);

  useEffect(() => {
    // The row whose menu was used may be gone now, and the focus with it.
    if (acted.current && document.activeElement === document.body) box.current?.focus();
    acted.current = false;
  }, [rows]);

  const pictures = rows.some((r) => r.picture);

  function openRow(e: MouseEvent, id: string) {
    if ((e.target as Element).closest("a, button, [role=menuitem]") || window.getSelection()?.toString())
      return;
    if (e.metaKey || e.ctrlKey) window.open(`/compose?post=${id}`, "_blank", "noopener");
    else router.push(`/compose?post=${id}`);
  }

  /** One request. Gives the Studio's reason when it is refused, else null. */
  async function send(row: SocialRow, path: string, body: unknown = {}, method = "POST") {
    setBusy(true);
    try {
      const res = await fetch(`/api/social/posts/${row.id}${path}`, {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
        credentials: "same-origin",
      });
      if (res.ok) {
        acted.current = true;
        return null;
      }
      return ((await res.json().catch(() => ({}))) as { message?: string }).message ?? t.failed;
    } catch {
      return t.offline;
    } finally {
      setBusy(false);
    }
  }

  const refuse = (reason: string) => toast.show({ title: reason, tone: "error" });

  function open(next: Ask) {
    setProblem(null);
    setAt(next.row.atInput);
    setAsk(next);
  }

  /** From an open dialog: a refusal stays in it, next to what can be changed. */
  async function confirm(done: string, path: string, body?: unknown, method?: string) {
    const refused = await send(ask!.row, path, body, method);
    setProblem(refused);
    if (refused) return;
    setAsk(null);
    toast.show({ title: done, tone: "success" });
    router.refresh();
  }

  async function retry(row: SocialRow) {
    const refused = await send(row, "/retry");
    if (refused) return refuse(refused);
    toast.show({
      title: t.retried(row.deliveries.filter((d) => d.status === "failed").length),
      tone: "success",
    });
    router.refresh();
  }

  async function edit(row: SocialRow) {
    const refused = await send(row, "/to-drafts");
    if (refused) return refuse(refused);
    router.push(`/compose?post=${row.id}`);
  }

  async function duplicate(row: SocialRow) {
    const refused = await duplicatePost(csrfToken, row.id);
    if (refused) refuse(refused);
  }

  const sortable = (sort: SocialSort, label: string) => {
    const on = shown.sort === sort;
    return {
      "aria-sort": on ? (shown.dir === "asc" ? ("ascending" as const) : ("descending" as const)) : undefined,
      children: (
        <Link
          href={socialHref({ ...shown, ...nextOrder(shown, sort) })}
          scroll={false}
          className={cn(
            "-mx-1 inline-flex items-center gap-0.5 rounded-sm px-1 no-underline hover:text-text",
            on ? "text-text" : "text-text-2",
          )}
        >
          {label}
          {on ? (
            <ChevronDownIcon size={16} className={shown.dir === "asc" ? "rotate-180" : undefined} />
          ) : (
            <SelectorIcon size={16} />
          )}
        </Link>
      ),
    };
  };

  return (
    <div ref={box} tabIndex={-1} className="@container outline-none" data-testid="social-list">
      <Table label={t.tableLabel}>
        <TableHead>
          <tr className={headHeight}>
            <TableHeaderCell>{t.columns.post}</TableHeaderCell>
            <TableHeaderCell className={middle}>{t.columns.status}</TableHeaderCell>
            <TableHeaderCell className={middle}>{t.columns.accounts}</TableHeaderCell>
            <TableHeaderCell className={middle} {...sortable("date", t.columns.date)} />
            <TableHeaderCell className={wide} {...sortable("updated", t.columns.updated)} />
            <TableHeaderCell>
              <span className="sr-only">{t.columns.actions}</span>
            </TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {rows.map((row) => {
            const text = row.text || t.noText;
            const facts = [
              t.by(row.author),
              row.reactions === null ? null : t.reactions(row.reactions),
              row.clicks === null ? null : t.clicks(row.clicks),
            ].filter((fact) => fact !== null);
            const badge = <Badge tone={TONES[row.status]}>{t.statuses[row.status]}</Badge>;
            return (
              <TableRow
                key={row.id}
                data-testid="social-row"
                onClick={(e) => openRow(e, row.id)}
                className="cursor-pointer"
              >
                <TableCell className="min-w-48 align-top">
                  <div className="flex items-start gap-3">
                    {row.picture ? (
                      <img
                        src={row.picture}
                        alt=""
                        width={40}
                        height={40}
                        loading="lazy"
                        className="size-10 flex-none rounded-md bg-surface-2 object-cover"
                      />
                    ) : pictures ? (
                      <span
                        aria-hidden="true"
                        className={cn("size-10 flex-none rounded-md bg-surface-2", middle)}
                      />
                    ) : null}
                    <div className="grid min-w-0 gap-1">
                      <Link
                        href={`/compose?post=${row.id}`}
                        className="line-clamp-2 max-w-[60ch] font-medium text-text no-underline [overflow-wrap:anywhere] hover:underline"
                      >
                        {text}
                      </Link>
                      <p className="flex flex-wrap gap-x-3 text-xs text-text-2">
                        {facts.map((fact) => (
                          <span key={fact}>{fact}</span>
                        ))}
                      </p>
                      {row.deliveries.map((d) =>
                        broke(d) && d.error ? (
                          <p
                            key={d.accountId}
                            className="max-w-[60ch] text-xs text-crit [overflow-wrap:anywhere]"
                          >
                            {t.reason(d.name, NETWORK_NAMES[d.network], d.error)}
                          </p>
                        ) : null,
                      )}
                      <div className="grid justify-items-start gap-1.5 pt-1 @2xl:hidden">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm tabular-nums">
                          {badge}
                          <span>
                            {row.at ?? (row.status === "draft" ? t.changed(row.updated) : t.noTime)}
                          </span>
                        </p>
                        <PostedTo row={row} />
                      </div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className={cn("align-top", middle)}>{badge}</TableCell>
                <TableCell className={cn("min-w-44 align-top", middle)}>
                  <PostedTo row={row} />
                </TableCell>
                <TableCell
                  className={cn(
                    "whitespace-nowrap align-top tabular-nums",
                    row.at ? "text-text" : "text-text-2",
                    middle,
                  )}
                >
                  {row.at ?? t.noTime}
                </TableCell>
                <TableCell className={cn("whitespace-nowrap align-top tabular-nums text-text-2", wide)}>
                  {row.updated}
                </TableCell>
                <TableCell className="w-12 px-1! align-top">
                  <RowMenu
                    row={row}
                    name={text.length > 60 ? `${text.slice(0, 60).trimEnd()}...` : text}
                    busy={busy}
                    canApprove={canApprove}
                    onAsk={(kind) => open({ kind, row })}
                    onRetry={() => void retry(row)}
                    onEdit={() => void edit(row)}
                    onDuplicate={() => void duplicate(row)}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <Dialog open={ask !== null} onOpenChange={(now) => (now || busy ? undefined : setAsk(null))}>
        {ask?.kind === "time" ? (
          <DialogContent
            title={t.time.title}
            footer={
              <>
                <Button
                  disabled={busy}
                  onClick={() => void confirm(t.time.done, "/reschedule", { slot: "next" })}
                >
                  {t.time.nextSlot}
                </Button>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() =>
                    at ? void confirm(t.time.done, "/reschedule", { at }) : setProblem(t.time.needed)
                  }
                >
                  {t.time.save}
                </Button>
              </>
            }
          >
            <div className="grid gap-1">
              <label htmlFor="social-time" className="text-sm font-medium">
                {t.time.label(timeZone)}
              </label>
              <Input
                id="social-time"
                data-first
                type="datetime-local"
                value={at}
                aria-invalid={problem !== null}
                aria-describedby="social-time-theirs"
                onChange={(e) => setAt(e.target.value)}
              />
              <p id="social-time-theirs" className="text-xs text-text-2">
                {theirTime}
              </p>
            </div>
            <Problem text={problem} />
          </DialogContent>
        ) : ask ? (
          <DialogContent
            title={ask.kind === "publish" ? t.publishNow.title : t.delete.title}
            description={
              ask.kind === "publish" ? t.publishNow.body(ask.row.deliveries.length) : t.delete.body
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy}>{t.cancel}</Button>
                </DialogClose>
                {ask.kind === "publish" ? (
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => void confirm(t.publishNow.done, "/publish-now")}
                  >
                    {t.publishNow.confirm}
                  </Button>
                ) : (
                  <Button
                    variant="critical"
                    disabled={busy}
                    onClick={() => void confirm(t.delete.done, "", {}, "DELETE")}
                  >
                    {t.delete.confirm}
                  </Button>
                )}
              </>
            }
          >
            <p className="line-clamp-3 [overflow-wrap:anywhere]">{ask.row.text || t.noText}</p>
            <Problem text={problem} />
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}

const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit">
      {text}
    </p>
  ) : null;

function RowMenu({
  row,
  name,
  busy,
  canApprove,
  onAsk,
  onRetry,
  onEdit,
  onDuplicate,
}: {
  row: SocialRow;
  name: string;
  busy: boolean;
  canApprove: boolean;
  onAsk: (kind: Ask["kind"]) => void;
  onRetry: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
}) {
  const chosen = useRef<Ask["kind"] | null>(null);
  const may = (action: SocialRow["can"][number]) => row.can.includes(action);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="plain"
          size="icon"
          disabled={busy}
          className="text-text-2 hover:bg-hover hover:text-text"
          aria-label={t.actionsFor(name)}
        >
          <MoreIcon size={18} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        // The dialog opens once the menu is closed: two of them at once would both hold on to the focus.
        onCloseAutoFocus={() => {
          if (chosen.current) onAsk(chosen.current);
          chosen.current = null;
        }}
        // A press in the menu is no press on the row: React hands it on although the menu stands elsewhere in the page.
        onClick={(e) => e.stopPropagation()}
      >
        <DropdownMenuItem asChild>
          <Link href={`/compose?post=${row.id}`} className="no-underline">
            {row.status === "draft" ? t.actions.openDraft : t.actions.openStatus}
          </Link>
        </DropdownMenuItem>
        {row.status === "waiting_approval" && canApprove ? (
          <DropdownMenuItem asChild>
            <Link href="/queue" className="no-underline">
              {t.actions.approve}
            </Link>
          </DropdownMenuItem>
        ) : null}
        {may("retry") ? <DropdownMenuItem onSelect={onRetry}>{t.actions.retry}</DropdownMenuItem> : null}
        {may("edit") ? <DropdownMenuItem onSelect={onEdit}>{t.actions.edit}</DropdownMenuItem> : null}
        {may("reschedule") ? (
          <DropdownMenuItem onSelect={() => (chosen.current = "time")}>
            {t.actions.reschedule}
          </DropdownMenuItem>
        ) : null}
        {may("publish") ? (
          <DropdownMenuItem onSelect={() => (chosen.current = "publish")}>
            {t.actions.publish}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={onDuplicate}>{t.actions.duplicate}</DropdownMenuItem>
        {may("delete") ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-crit" onSelect={() => (chosen.current = "delete")}>
              {t.actions.delete}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
