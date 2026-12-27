"use client";

import type { PostSort, PostStatus } from "@studio/core/blog/list";
import {
  Badge,
  Button,
  ChevronDownIcon,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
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
import { useRef, useState, type MouseEvent } from "react";
import { blogText as t } from "../../lib/blog-text";
import { nextOrder, postsHref, type ShownPosts } from "./post-list-link";

export type PostTableRow = {
  id: string;
  title: string;
  status: PostStatus;
  /** The websites the post is on, the main one first. */
  websites: string;
  authorName: string;
  /** When it goes out for a scheduled post, else the date in the post. */
  date: string;
  updated: string;
};

type Action = "visible" | "hidden" | "cancel_schedule";
type Failed = { id: string; title: string; reason: string };
type Ask = { action: Action; posts: PostTableRow[]; skipped: number };

const TONES: Record<PostStatus, BadgeTone> = {
  hidden: "neutral",
  in_review: "info",
  scheduled: "info",
  visible: "ok",
  failed: "crit",
};

/** The same rules as the server's, so a button never offers what would be refused. */
const APPLIES: Record<Action, (status: PostStatus) => boolean> = {
  visible: (s) => s !== "visible",
  hidden: (s) => s === "visible",
  cancel_schedule: (s) => s === "scheduled",
};
const ACTIONS = Object.keys(APPLIES) as Action[];

/**
 * The table measures its own width, not the window's. Below 56rem the author and the last change move under the
 * title, below 42rem the app and the date do too, so a phone reads every value without scrolling sideways.
 */
const wideCell = "whitespace-nowrap text-text-2 @max-4xl:hidden";
const middleCell = "whitespace-nowrap text-text-2 @max-2xl:hidden";
const headHeight = "h-10 touch:h-12";
const checkLabel = "flex min-h-7 items-center justify-center touch:min-h-tap touch:min-w-tap";
const checkCell = "w-10 px-0! touch:w-12";

export function PostTable({
  rows,
  shown,
  siteName,
  canPublish,
  csrfToken,
}: {
  rows: PostTableRow[];
  shown: ShownPosts;
  /** The site as texts name it. */
  /** Null when posts are kept in the Studio, so nothing goes to a site. */
  siteName: string | null;
  /** Every action on selected posts needs this permission, so without it there is nothing to select for. */
  canPublish: boolean;
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [picked, pick] = useState<ReadonlySet<string>>(new Set());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState<Failed[]>([]);
  const selectAll = useRef<HTMLInputElement | null>(null);

  const selected = rows.filter((r) => picked.has(r.id));
  const all = selected.length === rows.length;
  const busy = at > 0;

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    pick(next);
  };

  function openRow(e: MouseEvent, id: string) {
    // The title is the real link; the rest of the row only helps the pointer, and never while text is being marked.
    if ((e.target as Element).closest("a, button, input, label") || window.getSelection()?.toString()) return;
    if (e.metaKey || e.ctrlKey) window.open(`/posts/${id}`, "_blank", "noopener");
    else router.push(`/posts/${id}`);
  }

  function start(action: Action) {
    const posts = selected.filter((r) => APPLIES[action](r.status));
    setFailed([]);
    setAsk({ action, posts, skipped: selected.length - posts.length });
  }

  async function change(id: string, action: Action): Promise<string | null> {
    try {
      const res = await fetch(`/api/posts/${id}/visibility`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ action }),
      });
      if (res.ok) return null;
      return ((await res.json()) as { message?: string }).message ?? t.bulkFailedOne;
    } catch {
      return t.bulkOffline;
    }
  }

  async function run({ action, posts }: Ask) {
    const missed: Failed[] = [];
    // One after the other: each is a commit to the same repository.
    for (const [i, post] of posts.entries()) {
      setAt(i + 1);
      const reason = await change(post.id, action);
      if (reason) missed.push({ id: post.id, title: post.title, reason });
    }
    setAt(0);
    pick(new Set(missed.map((m) => m.id)));
    setFailed(missed);
    if (missed.length === 0) {
      setAsk(null);
      toast.show({ title: t.bulk[action].done(posts.length), tone: "success" });
      // The button that opened the dialog is gone with the selection, so the keyboard goes back to the table.
      setTimeout(() => selectAll.current?.focus());
    }
    router.refresh();
  }

  const heading = (sort: PostSort, label: string) => {
    const on = shown.sort === sort;
    return {
      "aria-sort": on ? (shown.dir === "asc" ? ("ascending" as const) : ("descending" as const)) : undefined,
      children: (
        <Link
          href={postsHref({ ...shown, ...nextOrder(shown, sort) })}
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
    <div className="@container relative" data-testid="post-list">
      {selected.length > 0 ? (
        // Lies over the column names instead of pushing the rows down under the pointer.
        <div
          role="group"
          aria-label={t.bulkLabel}
          className={cn(
            "absolute left-10 right-0 top-0 z-10 flex items-center gap-2 overflow-x-auto border-b border-border bg-surface-2 px-3 touch:left-12",
            headHeight,
          )}
        >
          <span role="status" className="mr-1 whitespace-nowrap text-xs font-medium">
            {t.selected(selected.length)}
          </span>
          {ACTIONS.filter((a) => selected.some((r) => APPLIES[a](r.status))).map((a) => (
            <Button key={a} className="shrink-0" onClick={() => start(a)}>
              {t.bulk[a].button}
            </Button>
          ))}
        </div>
      ) : null}
      <Table label={t.tableLabel}>
        <TableHead>
          <tr className={headHeight}>
            {canPublish ? (
              <TableHeaderCell className={checkCell}>
                <label className={checkLabel}>
                  <input
                    type="checkbox"
                    aria-label={t.selectAll}
                    checked={all}
                    ref={(el) => {
                      selectAll.current = el;
                      if (el) el.indeterminate = selected.length > 0 && !all;
                    }}
                    onChange={() => pick(new Set(all ? [] : rows.map((r) => r.id)))}
                  />
                </label>
              </TableHeaderCell>
            ) : null}
            <TableHeaderCell {...heading("title", t.columns.title)} />
            <TableHeaderCell>{t.columns.status}</TableHeaderCell>
            <TableHeaderCell className="@max-2xl:hidden">{t.columns.app}</TableHeaderCell>
            <TableHeaderCell className="@max-4xl:hidden">{t.columns.author}</TableHeaderCell>
            <TableHeaderCell className="@max-2xl:hidden" {...heading("date", t.columns.date)} />
            <TableHeaderCell className="@max-4xl:hidden" {...heading("updated", t.columns.updated)} />
          </tr>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow
              key={r.id}
              onClick={(e) => openRow(e, r.id)}
              className={cn("cursor-pointer", picked.has(r.id) && "bg-surface-2")}
            >
              {canPublish ? (
                <TableCell className={checkCell}>
                  <label className={checkLabel}>
                    <input
                      type="checkbox"
                      aria-label={t.select(r.title)}
                      checked={picked.has(r.id)}
                      onChange={() => toggle(r.id)}
                    />
                  </label>
                </TableCell>
              ) : null}
              <TableCell>
                <Link
                  href={`/posts/${r.id}`}
                  className="inline-flex items-center font-medium text-text no-underline [overflow-wrap:anywhere] hover:underline touch:min-h-tap"
                >
                  {r.title}
                </Link>
                <span className="flex flex-wrap gap-x-3 text-xs text-text-2 @4xl:hidden">
                  <span className="@2xl:hidden">{r.websites}</span>
                  <span className="@2xl:hidden">{r.date}</span>
                  <span>{r.authorName}</span>
                  <span>{t.changed(r.updated)}</span>
                </span>
              </TableCell>
              <TableCell>
                <Badge tone={TONES[r.status]}>{t.statuses[r.status]}</Badge>
              </TableCell>
              <TableCell className="min-w-32 text-text-2 [overflow-wrap:anywhere] @max-2xl:hidden">
                {r.websites}
              </TableCell>
              <TableCell className={wideCell}>{r.authorName}</TableCell>
              <TableCell className={cn(middleCell, "tabular-nums")}>{r.date}</TableCell>
              <TableCell className={cn(wideCell, "tabular-nums")}>{r.updated}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Dialog open={ask !== null} onOpenChange={(open) => (open || busy ? undefined : setAsk(null))}>
        {ask ? (
          failed.length > 0 ? (
            <DialogContent
              title={t.bulkFailedTitle(failed.length, ask.posts.length)}
              footer={
                <DialogClose asChild>
                  <Button>{t.bulkClose}</Button>
                </DialogClose>
              }
            >
              <div role="alert" className="grid gap-3">
                <p>{failed.length < ask.posts.length ? t.bulkFailedBody : t.bulkFailedAll}</p>
                <ul className="grid gap-2">
                  {failed.map((f) => (
                    <li key={f.id} className="[overflow-wrap:anywhere]">
                      <Link href={`/posts/${f.id}`} className="font-medium">
                        {f.title}
                      </Link>
                      <span className="block text-crit">{f.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </DialogContent>
          ) : (
            <DialogContent
              title={t.bulk[ask.action].title(ask.posts.length)}
              description={t.bulk[ask.action].body(siteName)}
              footer={
                <>
                  <DialogClose asChild>
                    <Button disabled={busy}>{t.bulkCancel}</Button>
                  </DialogClose>
                  <Button variant="primary" disabled={busy} onClick={() => void run(ask)}>
                    {busy ? t.bulk[ask.action].doing(at, ask.posts.length) : t.bulk[ask.action].button}
                  </Button>
                </>
              }
            >
              <ul className="grid list-disc gap-1 pl-5">
                {ask.posts.map((p) => (
                  <li key={p.id} className="[overflow-wrap:anywhere]">
                    {p.title}
                  </li>
                ))}
              </ul>
              {ask.skipped > 0 ? <p className="text-text-2">{t.bulkSkipped(ask.skipped)}</p> : null}
            </DialogContent>
          )
        ) : null}
      </Dialog>
    </div>
  );
}
