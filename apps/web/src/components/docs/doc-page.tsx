"use client";

import type { DocView } from "@studio/core/docs/docs";
import type { DocNames } from "@studio/core/docs/names";
import type { DocJson } from "@studio/core/docs/schema";
import type { DocReader } from "@studio/core/docs/steps";
import type { TableLook } from "@studio/core/docs/table/look";
import type { TemplateItem } from "@studio/core/docs/templates";
import {
  Button,
  cn,
  CommentIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  LockIcon,
  MoreIcon,
  useToast,
} from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { docCall } from "../../lib/docs-api";
import { startPage } from "../../lib/docs-editor/kept";
import { tablePort } from "../../lib/docs-table/port";
import { TableStore } from "../../lib/docs-table/store";
import type { SaveState } from "../../lib/docs-editor/sync";
import { dayWords, docsText as t } from "../../lib/docs-text";
import { tablesText } from "../../lib/tables-text";
import { CommentsPanel, type About, type CommentItem } from "./comments-panel";
import { useDocActions } from "./doc-actions";
import { KeysDialog, TemplateDialog, ToPostDialog } from "./doc-dialogs";
import { DocTitle } from "./doc-title";
import { TemplateList } from "./docs-home";
import { useDocs } from "./docs-context";
import { unitById } from "./editor/block-handle";
import { DocText, type DocTextHandle, type Start } from "./editor/doc-text";
import { MoveDialog } from "./move-dialog";
import { RowValues, type OpenRow } from "./table/row-values";
import { TableGone, TableView } from "./table/table-view";
import { VersionsPanel } from "./versions-panel";

export type OpenDoc = Omit<DocView, "createdAt" | "updatedAt"> & { updatedAt: string };
type Panel = "comments" | "versions" | "move" | "template" | "toPost" | "keys" | null;
type Trouble = "too_far" | "locked" | "gone" | "ownLost" | null;

const COMMENTS_EVERY = 30_000;

/** One open doc: where it is, who is there, its title and its text. */
export function DocPage({
  doc: given,
  names,
  comments: givenComments,
  workspace,
  idea,
  look,
  row: openRow,
}: {
  doc: OpenDoc;
  names: DocNames;
  comments: CommentItem[];
  /** The idea of the content plan this doc is the brief for. */
  idea: { id: string; title: string } | null;
  /** Stands on paper, where the Studio around the doc does not. */
  workspace: string;
  /** What the table shows first, when the doc is one. */
  look: TableLook | null;
  /** What it has in its table, when the doc is a row. */
  row: OpenRow | null;
}) {
  const { csrfToken, memberId, memberName, timeZone, canManage, canPost, docs, patch, newDoc, takeFresh } =
    useDocs();
  const act = useDocActions();
  const { show } = useToast();
  const router = useRouter();
  const go = useCallback(
    (href: string, newTab?: boolean) =>
      newTab ? void window.open(href, "_blank", "noopener,noreferrer") : router.push(href),
    [router],
  );
  const { id } = given;
  const item = docs.find((d) => d.id === id);

  const [title, setTitle] = useState(given.title);
  const [lockedBy, setLockedBy] = useState(given.lockedBy);
  const [others, setOthers] = useState<DocReader[]>([]);
  const [save, setSave] = useState<SaveState | null>(null);
  const [edited, setEdited] = useState({ at: given.updatedAt, by: given.updatedBy });
  const [empty, setEmpty] = useState(false);
  const [start, setStart] = useState<(Start & { round: number }) | null>(null);
  const [trouble, setTrouble] = useState<Trouble>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [about, setAbout] = useState<About>(null);
  const [comments, setComments] = useState(givenComments);
  const text = useRef<DocTextHandle>(null);
  const titleField = useRef<HTMLTextAreaElement>(null);
  /** When this page saved its title or lock. What the server was asked before that is older. */
  const titleSaved = useRef(0);
  const lockSaved = useRef(0);
  const fresh = useRef(false);
  const wrote = useRef(false);

  /* ---------- Opening ---------- */

  useEffect(() => {
    let gone = false;
    // In a moment, so that a page that opens and closes at once does not take the text a closed one left.
    const timer = setTimeout(async () => {
      const page = await startPage(memberId, id);
      if (!gone) setStart({ body: given.body, version: given.version, ...page, round: 0 });
    });
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // The doc is opened once; a doc that changed comes through its steps.
  }, [id, memberId]);

  useEffect(() => {
    if (takeFresh(id)) fresh.current = true;
    if (!fresh.current) return;
    // The shell puts the focus on the page when the address changes. The title comes after that.
    const frame = requestAnimationFrame(() => titleField.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [id, takeFresh]);

  /** The doc as the team has it, for a page whose own text cannot go on. */
  const loadAgain = useCallback(async () => {
    const answer = await docCall<{ doc: OpenDoc }>(`/${id}`, csrfToken);
    if (!answer.ok) return false;
    const { doc } = answer.data;
    const page = await startPage(memberId, id);
    setTitle(doc.title);
    setLockedBy(doc.lockedBy);
    setStart((old) => ({
      body: doc.body,
      version: doc.version,
      client: page.client,
      kept: null,
      round: (old?.round ?? 0) + 1,
    }));
    return true;
  }, [id, csrfToken, memberId]);

  const over = async (reason: "too_far" | "locked" | "gone", own: DocJson) => {
    if (reason === "gone") return setTrouble("gone");
    const kept = await docCall(`/${id}/versions`, csrfToken, { method: "POST", body: { body: own } });
    setTrouble(kept.ok && (await loadAgain()) ? reason : "ownLost");
  };

  /* ---------- Comments ---------- */

  const loadComments = useCallback(async () => {
    const answer = await docCall<{ comments: CommentItem[] }>(`/${id}/comments`, csrfToken);
    if (answer.ok) setComments(answer.data.comments);
  }, [id, csrfToken]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void loadComments();
    }, COMMENTS_EVERY);
    return () => clearInterval(timer);
  }, [loadComments]);

  const counts = useMemo(() => {
    const found = new Map<string, number>();
    for (const c of comments)
      if (c.blockId && c.parentId === null && !c.settled)
        found.set(c.blockId, (found.get(c.blockId) ?? 0) + 1);
    return found;
  }, [comments]);
  const openCount = comments.filter((c) => c.parentId === null && !c.settled).length;

  const commentOn = (blockId: string | null) => {
    const editor = text.current?.editor;
    const unit = blockId && editor ? unitById(editor, blockId) : null;
    setAbout(blockId ? { id: blockId, words: unit?.node.textContent.slice(0, 200) ?? "" } : null);
    setPanel("comments");
    void loadComments();
  };

  /* ---------- What the menu does ---------- */

  const locked = lockedBy !== null || trouble === "gone" || trouble === "ownLost";
  const flush = useCallback(async () => (await text.current?.flush()) ?? true, []);
  const named = { id, title, parentId: given.parentId };

  async function lock(on: boolean) {
    // What was just written belongs to the doc that gets locked.
    if (on && !(await flush())) return;
    if (!(await act.lock(named, on))) return;
    lockSaved.current = Date.now();
    setLockedBy(on ? memberName : null);
  }

  async function copyMarkdown() {
    const editor = text.current?.editor;
    if (!editor) return;
    const { docToMarkdown } = await import("@studio/core/docs/markdown");
    const all = text.current!.names.all();
    const titleIn = (found: { state: string; title?: string } | undefined) =>
      found?.state === "ok" ? found.title || t.untitled : null;
    const { markdown } = docToMarkdown(editor.getJSON() as DocJson, {
      for: "copy",
      names: {
        person: (who) => {
          const found = all.people[who];
          return found?.state === "ok" ? found.name : null;
        },
        doc: (which) => titleIn(all.docs[which]),
        post: (kind, which) => titleIn(all[kind][which]),
      },
      picture: (media) => `${location.origin}/api/media/${media}/file`,
    });
    navigator.clipboard.writeText(`${title ? `# ${title}\n\n` : ""}${markdown}\n`).then(
      () => show({ title: t.said.markdown, tone: "success" }),
      () => show({ title: t.said.markdownFailed, tone: "error" }),
    );
  }

  const m = t.menu;
  const pinned = item?.pinned ?? given.pinned;
  const mine = item?.privateToMe ?? given.privateToMe;
  const siblingsLocked = lockedBy !== null;
  const row = (label: string, run: () => void, options: { disabled?: boolean; className?: string } = {}) => (
    <DropdownMenuItem {...options} onSelect={run}>
      {label}
    </DropdownMenuItem>
  );

  const path = (item ? undefined : given.path) ?? [];
  const day = dayWords(edited.at, timeZone, new Date());

  return (
    <article
      className="doc-page rounded-lg bg-surface shadow-card"
      data-start={(start && empty && !locked) || look ? "" : undefined}
    >
      <p className="doc-paper">{workspace}</p>
      <header
        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 text-xs text-text-2 desktop:px-5"
        data-print-hide=""
      >
        <Crumbs id={id} given={path} />
        <span className="flex-1" />
        <Others others={others} memberId={memberId} />
        <SaveWords state={save} words={t.edited(day, edited.by)} />
        <div className="flex items-center">
          <Button
            variant="plain"
            aria-label={t.page.comments(openCount)}
            title={t.comments.title}
            className="min-w-8 px-2 touch:min-w-tap"
            onClick={() => commentOn(null)}
          >
            <CommentIcon size={16} />
            {openCount > 0 ? openCount : null}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="plain" size="icon" aria-label={t.page.more}>
                <MoreIcon size={16} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {row(pinned ? m.unpin : m.pin, () => void act.pin(named, !pinned))}
              {row(m.inside, () => void newDoc({ parentId: id }))}
              {openRow ? null : row(m.move, () => setPanel("move"), { disabled: siblingsLocked || !item })}
              {row(m.copy, () => void flush().then(() => act.copy(named)))}
              <DropdownMenuSeparator />
              {row(m.versions, () => setPanel("versions"))}
              {look || openRow ? null : row(m.template, () => setPanel("template"))}
              {canPost ? row(m.toPost, () => setPanel("toPost")) : null}
              {row(m.markdown, () => void copyMarkdown())}
              {row(m.print, () => window.print())}
              <DropdownMenuSeparator />
              {openRow
                ? null
                : mine
                  ? row(m.share, () => setPanel("move"), { disabled: siblingsLocked || !item })
                  : row(m.mine, () => void act.keepForMe(named, true), { disabled: siblingsLocked })}
              {canManage ? row(lockedBy ? m.unlock : m.lock, () => void lock(!lockedBy)) : null}
              {row(m.keys, () => setPanel("keys"), { className: "phone:hidden" })}
              <DropdownMenuSeparator />
              {row(m.delete, () => void act.remove(named), { disabled: siblingsLocked })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {mine ? (
        <div className="px-4 pt-2 desktop:px-5" data-print-hide="">
          <Notice>{t.page.onlyMe}</Notice>
        </div>
      ) : null}
      {idea ? (
        <p className="px-4 pt-2 text-sm text-text-2 desktop:px-5" data-print-hide="">
          {t.page.briefFor}{" "}
          <Link
            href={`/plan?idea=${idea.id}`}
            className="inline-flex items-center text-link underline underline-offset-3 [overflow-wrap:anywhere] touch:min-h-tap"
          >
            {idea.title}
          </Link>
        </p>
      ) : null}
      {/* In sight wherever somebody writes: without it a long doc would hide that the words are not saved. */}
      <div className="sticky top-16 z-20 grid gap-2 px-4 pt-2 empty:hidden desktop:px-5" data-print-hide="">
        {lockedBy ? (
          <Notice>
            <span>
              <LockIcon size={16} className="mr-1.5 inline align-[-0.1875rem]" />
              {t.page.lockedBy(lockedBy)}
            </span>
            {canManage ? (
              <button type="button" className={noticeAction} onClick={() => void lock(false)}>
                {t.page.unlock}
              </button>
            ) : null}
          </Notice>
        ) : null}
        <SaveNotice state={save} onAgain={() => text.current?.again()} />
        <TroubleNotice trouble={trouble} onClose={() => setTrouble(null)} />
      </div>

      <DocTitle
        ref={titleField}
        docId={id}
        value={title}
        placeholder={look ? tablesText.untitled : openRow ? tablesText.rows.untitled : t.untitled}
        readOnly={locked}
        onChange={(next) => {
          titleSaved.current = Number.POSITIVE_INFINITY;
          setTitle(next);
          patch(id, { title: next });
        }}
        onSettled={(saved) => {
          titleSaved.current = Date.now();
          // The list may have been read again in the meantime, without the new title.
          if (saved !== null) patch(id, { title: saved });
        }}
        onLeave={() => text.current?.focus("start")}
      />

      {look ? (
        <div className="px-4 pb-6 desktop:pl-17 desktop:pr-8">
          <TableView
            make={() => new TableStore(tablePort(id, csrfToken), { first: look })}
            go={go}
            // The view stands in the address, so a link to it leads there and the way back too.
            onView={(view) => history.replaceState(null, "", `/docs/${id}?view=${view}`)}
            gone={<TableGone />}
          />
        </div>
      ) : null}
      {openRow ? <RowValues given={openRow} go={go} /> : null}

      {start ? (
        <DocText
          key={start.round}
          ref={text}
          docId={id}
          start={start}
          names={names}
          locked={locked}
          comments={counts}
          onSave={(state) => {
            // Opening a doc saves nothing, so it goes on saying who changed it last.
            if (state.is === "saved" && !wrote.current) return;
            wrote.current = true;
            setSave(state);
            if (state.is === "saved") {
              const at = new Date().toISOString();
              setEdited({ at, by: memberName });
              patch(id, { updatedAt: at, updatedBy: memberName });
            }
          }}
          onNews={(news, askedAt) => {
            setOthers(news.others);
            if (askedAt > lockSaved.current) setLockedBy(news.lockedBy);
            // The title somebody writes right now is theirs until they leave it.
            const older = askedAt <= titleSaved.current;
            if (!older && document.activeElement !== titleField.current && news.title !== title) {
              setTitle(news.title);
              patch(id, { title: news.title });
            }
          }}
          onOver={(reason, own) => void over(reason, own)}
          onEmpty={setEmpty}
          onComment={commentOn}
          onTitle={() => titleField.current?.focus()}
        />
      ) : (
        <div className="min-h-[40dvh]" />
      )}
      {start && empty && !locked && !look && !openRow ? (
        <Templates
          onChoose={async (template) => {
            const answer = await docCall<{ title: string; body: DocJson }>(
              `/templates/${encodeURIComponent(template.id)}`,
              csrfToken,
            );
            const editor = text.current?.editor;
            if (!answer.ok) return show({ title: answer.message, tone: "error" });
            if (!editor) return;
            editor.commands.setContent(answer.data.body, { emitUpdate: true });
            if (!title) {
              titleSaved.current = Number.POSITIVE_INFINITY;
              setTitle(answer.data.title);
              patch(id, { title: answer.data.title });
              await act.call(`/${id}`, "PATCH", { title: answer.data.title });
              titleSaved.current = Date.now();
            }
            text.current?.focus("start");
          }}
        />
      ) : null}

      <CommentsPanel
        docId={id}
        open={panel === "comments"}
        about={about}
        comments={comments}
        isThere={(blockId) => {
          const editor = text.current?.editor;
          return editor ? unitById(editor, blockId) !== null : false;
        }}
        onClose={() => setPanel(null)}
        onAbout={setAbout}
        onShow={(blockId) => {
          setPanel(null);
          requestAnimationFrame(() => text.current?.show(blockId));
        }}
        onChanged={loadComments}
      />
      <VersionsPanel
        docId={id}
        open={panel === "versions"}
        locked={locked}
        onClose={() => setPanel(null)}
        onBack={() => text.current?.again()}
      />
      <MoveDialog doc={panel === "move" ? (item ?? null) : null} onClose={() => setPanel(null)} />
      <TemplateDialog
        doc={named}
        onlyMe={mine}
        open={panel === "template"}
        onClose={() => setPanel(null)}
        flush={flush}
      />
      <ToPostDialog
        doc={named}
        open={panel === "toPost"}
        onClose={() => {
          setPanel(null);
          text.current?.again();
        }}
        flush={flush}
      />
      <KeysDialog open={panel === "keys"} onClose={() => setPanel(null)} />
    </article>
  );
}

const noticeAction =
  "ml-auto min-h-7 font-medium text-link underline underline-offset-3 hover:no-underline touch:min-h-tap";

function Notice({
  tone = "quiet",
  children,
  alert,
}: {
  tone?: "quiet" | "warn" | "crit";
  children: ReactNode;
  alert?: boolean;
}) {
  return (
    <div
      role={alert ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center gap-x-2 rounded-md px-3 py-1.5 text-sm",
        tone === "quiet" && "bg-surface-2",
        tone === "warn" && "bg-warn-bg text-warn",
        tone === "crit" && "bg-crit-bg text-crit",
      )}
    >
      {children}
    </div>
  );
}

function SaveNotice({ state, onAgain }: { state: SaveState | null; onAgain: () => void }) {
  if (state?.is !== "waiting" && state?.is !== "refused") return null;
  return (
    <Notice tone="warn" alert>
      {state.is === "refused" ? state.message : t.save.waiting}
      <button type="button" className={cn(noticeAction, "text-warn")} onClick={onAgain}>
        {t.save.again}
      </button>
    </Notice>
  );
}

function TroubleNotice({ trouble, onClose }: { trouble: Trouble; onClose: () => void }) {
  if (!trouble) return null;
  const [title, body] = {
    too_far: [t.save.tooFar, t.save.tooFarBody],
    locked: [t.save.lockedNow, t.save.lockedBody],
    gone: [t.save.gone, t.save.goneBody],
    ownLost: [t.save.ownLost, ""],
  }[trouble] as [string, string];
  return (
    <Notice tone={trouble === "ownLost" || trouble === "gone" ? "crit" : "warn"} alert>
      <span>
        <strong className="font-strong">{title}.</strong> {body}
      </span>
      {trouble === "too_far" || trouble === "locked" ? (
        <button type="button" className={cn(noticeAction, "text-warn")} onClick={onClose}>
          {t.close}
        </button>
      ) : null}
    </Notice>
  );
}

/** Quiet while everything is as it should be: who changed the doc last, and "Saving" only while it takes. */
function SaveWords({ state, words }: { state: SaveState | null; words: string }) {
  const now = state?.is === "saving" ? t.save.saving : state?.is === "saved" ? t.save.saved : words;
  return (
    <span className="min-w-14 text-right phone:order-last phone:w-full phone:text-left">
      {state?.is === "waiting" || state?.is === "refused" ? t.save.notSaved : now}
    </span>
  );
}

function Crumbs({ id, given }: { id: string; given: { id: string; title: string }[] }) {
  const { pathOf } = useDocs();
  const known = pathOf(id);
  const path = known.length > 0 ? known : given;
  const link = "text-text-2 underline decoration-border underline-offset-4 hover:text-text";
  return (
    <nav aria-label={t.page.crumbs} className="flex flex-wrap items-center gap-x-1.5 text-sm">
      <Link href="/docs" className={cn(link, "touch:inline-flex touch:min-h-tap touch:items-center")}>
        {t.title}
      </Link>
      {path.map((p) => (
        <Fragment key={p.id}>
          <span aria-hidden="true">/</span>
          <Link
            href={`/docs/${p.id}`}
            className={cn(
              link,
              "[overflow-wrap:anywhere] touch:inline-flex touch:min-h-tap touch:items-center",
            )}
          >
            {p.title || t.untitled}
          </Link>
        </Fragment>
      ))}
    </nav>
  );
}

/** Who has the doc open, each person once. */
function Others({ others, memberId }: { others: DocReader[]; memberId: string }) {
  const people = [
    ...new Map(others.filter((o) => o.memberId !== memberId).map((o) => [o.memberId, o])).values(),
  ];
  const words = t.page.here(people.map((p) => p.name));
  return (
    <span role="status" className={cn("flex items-center gap-1.5", !words && "sr-only")}>
      {people.slice(0, 3).map((p) => (
        <span
          key={p.memberId}
          aria-hidden="true"
          className="grid size-5.5 flex-none place-items-center rounded-full bg-neutral-bg text-[10px] font-strong text-text"
        >
          {[...p.name][0]?.toUpperCase()}
        </span>
      ))}
      {words}
    </span>
  );
}

function Templates({ onChoose }: { onChoose: (template: TemplateItem) => Promise<unknown> }) {
  const { csrfToken } = useDocs();
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  useEffect(() => {
    void docCall<{ templates: TemplateItem[] }>("/templates", csrfToken).then(
      (answer) => answer.ok && setTemplates(answer.data.templates),
    );
  }, [csrfToken]);
  if (templates.length === 0) return null;
  return (
    <section
      aria-labelledby="doc-templates"
      className="grid gap-2 px-4 pb-8 desktop:pl-17 desktop:pr-8"
      data-print-hide=""
    >
      <h2 id="doc-templates" className="font-sans text-sm font-medium text-text-2">
        {t.page.templates}
      </h2>
      <TemplateList templates={templates} onChoose={(x) => void onChoose(x)} />
    </section>
  );
}
