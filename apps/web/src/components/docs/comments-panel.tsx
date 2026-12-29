"use client";

import type { DocComment } from "@studio/core/docs/comments";
import { Button, cn, Sheet, SheetContent, Textarea } from "@studio/ui";
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { docsText, momentWords } from "../../lib/docs-text";
import { useDocActions } from "./doc-actions";
import { useDocs } from "./docs-context";

const t = docsText.comments;
export type CommentItem = Omit<DocComment, "createdAt"> & { createdAt: string };
/** The block a new comment is about. Null: the whole doc. */
export type About = { id: string; words: string } | null;

const quiet = "min-h-7 text-xs font-medium text-link hover:underline touch:min-h-tap touch:text-sm";

/** Comments on the doc and its blocks, with their answers. */
export function CommentsPanel({
  docId,
  open,
  about,
  comments,
  isThere,
  onClose,
  onAbout,
  onShow,
  onChanged,
}: {
  docId: string;
  open: boolean;
  about: About;
  comments: CommentItem[];
  /** Whether a block still stands in the text. */
  isThere: (blockId: string) => boolean;
  onClose: () => void;
  onAbout: (about: About) => void;
  onShow: (blockId: string) => void;
  onChanged: () => Promise<void>;
}) {
  const act = useDocActions();
  const field = useRef<HTMLTextAreaElement>(null);
  const [settledShown, setSettledShown] = useState(false);
  const roots = comments.filter((c) => c.parentId === null);
  const active = roots.filter((c) => !c.settled);
  const settled = roots.filter((c) => c.settled);
  // What the member asked about comes first, so an answer is given where the question stands.
  const first = active.filter((c) => about && c.blockId === about.id);
  const list = [...first, ...active.filter((c) => !first.includes(c))];

  const send = async (body: { text: string; blockId?: string; parentId?: string }) => {
    const done = await act.call(`/${docId}/comments`, "POST", body);
    if (done) await onChanged();
    return done !== null;
  };
  const thread = (c: CommentItem) => (
    <Thread
      key={c.id}
      comment={c}
      answers={comments.filter((a) => a.parentId === c.id)}
      there={c.blockId !== null && isThere(c.blockId)}
      onShow={onShow}
      onAnswer={(text) => send({ text, parentId: c.id })}
      onSettle={async (on) => {
        if (await act.call(`/${docId}/comments/${c.id}`, "PATCH", { settled: on })) await onChanged();
      }}
      onDelete={async (id) => {
        if (await act.call(`/${docId}/comments/${id}`, "DELETE", undefined)) await onChanged();
      }}
    />
  );

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={t.title}
        side="right"
        onOpenAutoFocus={(e) => {
          // Whoever chose a block came to write. From the button above the doc they may only want to read.
          if (!about) return;
          e.preventDefault();
          field.current?.focus();
        }}
      >
        <div className="grid gap-4 p-4">
          {about ? (
            <div className="grid gap-1 rounded-md bg-surface-2 px-3 py-2 text-sm">
              <p className="line-clamp-2 [overflow-wrap:anywhere]">
                <span className="text-text-2">{t.about}: </span>
                {about.words || t.noWords}
              </p>
              <button type="button" className={cn(quiet, "justify-self-start")} onClick={() => onAbout(null)}>
                {t.whole}
              </button>
            </div>
          ) : null}
          <Write
            key={about?.id ?? "doc"}
            field={field}
            label={about ? t.fieldBlock : t.field}
            send={t.send}
            onSend={(text) => send({ text, blockId: about?.id })}
          />
          <p className="-mt-2 text-xs text-text-2">{t.notEveryone}</p>
          {roots.length === 0 ? <p className="text-text-2">{t.empty}</p> : null}
          {list.length > 0 ? <ul className="m-0 grid list-none gap-3 p-0">{list.map(thread)}</ul> : null}
          {settled.length > 0 ? (
            <button
              type="button"
              aria-expanded={settledShown}
              className={cn(quiet, "justify-self-start")}
              onClick={() => setSettledShown(!settledShown)}
            >
              {settledShown ? t.hideSettled : t.showSettled(settled.length)}
            </button>
          ) : null}
          {settledShown ? <ul className="m-0 grid list-none gap-3 p-0">{settled.map(thread)}</ul> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Thread({
  comment: c,
  answers,
  there,
  onShow,
  onAnswer,
  onSettle,
  onDelete,
}: {
  comment: CommentItem;
  answers: CommentItem[];
  there: boolean;
  onShow: (blockId: string) => void;
  onAnswer: (text: string) => Promise<boolean>;
  onSettle: (on: boolean) => void;
  onDelete: (id: string) => void;
}) {
  const [answering, setAnswering] = useState(false);
  return (
    <li className="grid gap-2 rounded-lg p-3 shadow-card">
      {c.blockId ? (
        <div className="grid justify-items-start gap-0.5 text-xs text-text-2">
          <p className="line-clamp-2 [overflow-wrap:anywhere]">
            {there ? c.quote || t.noWords : `${t.blockGone} ${c.quote || t.noWords}`}
          </p>
          {there ? (
            <button type="button" className={quiet} onClick={() => onShow(c.blockId!)}>
              {t.go}
            </button>
          ) : null}
        </div>
      ) : null}
      <Said comment={c} onDelete={onDelete} />
      {answers.length > 0 ? (
        <ul className="m-0 grid list-none gap-2 border-l border-border p-0 pl-3">
          {answers.map((a) => (
            <li key={a.id}>
              <Said comment={a} onDelete={onDelete} />
            </li>
          ))}
        </ul>
      ) : null}
      {c.settled ? (
        <p className="text-xs text-text-2">{t.settledBy(c.settledBy ?? t.somebody)}</p>
      ) : answering ? (
        <Write
          label={t.answerField(c.by ?? t.somebody)}
          send={t.answer}
          onSend={async (text) => {
            const done = await onAnswer(text);
            if (done) setAnswering(false);
            return done;
          }}
          onCancel={() => setAnswering(false)}
        />
      ) : null}
      <div className="flex gap-4">
        {c.settled ? (
          <button type="button" className={quiet} onClick={() => onSettle(false)}>
            {t.reopen}
          </button>
        ) : (
          <>
            {answering ? null : (
              <button type="button" className={quiet} onClick={() => setAnswering(true)}>
                {t.answer}
              </button>
            )}
            <button type="button" className={quiet} onClick={() => onSettle(true)}>
              {t.settle}
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function Said({ comment: c, onDelete }: { comment: CommentItem; onDelete: (id: string) => void }) {
  const { timeZone, now } = useDocs();
  return (
    <div className="grid gap-0.5">
      <div className="flex items-baseline gap-2">
        <span className="font-medium">{c.by ?? t.somebody}</span>
        <span className="flex-1 text-xs text-text-2">
          {momentWords(c.createdAt, timeZone, new Date(Math.max(Date.parse(now), Date.parse(c.createdAt))))}
        </span>
        {c.mine ? (
          <button type="button" className={cn(quiet, "text-text-2")} onClick={() => onDelete(c.id)}>
            {t.delete}
          </button>
        ) : null}
      </div>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.text}</p>
    </div>
  );
}

function Write({
  field: given,
  label,
  send,
  onSend,
  onCancel,
}: {
  field?: RefObject<HTMLTextAreaElement | null>;
  label: string;
  send: string;
  onSend: (text: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const own = useRef<HTMLTextAreaElement>(null);
  const field = given ?? own;
  useEffect(() => {
    if (onCancel) field.current?.focus();
    // Only when it opens.
  }, []);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onSend(text.trim())) setText("");
    setBusy(false);
  }
  return (
    <form className="grid gap-2" onSubmit={(e) => void submit(e)}>
      <label className="grid gap-1 text-sm">
        {label}
        <Textarea
          ref={field}
          value={text}
          rows={3}
          maxLength={4000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
          }}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {send}
        </Button>
        {onCancel ? <Button onClick={onCancel}>{docsText.cancel}</Button> : null}
      </div>
    </form>
  );
}
