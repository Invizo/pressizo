"use client";

import type { IdeaFilterRef } from "@studio/core/docs/schema";
import type { FoundDoc } from "@studio/core/docs/docs";
import type { MediaView } from "@studio/core/media/http";
import type { Found } from "@studio/core/search/search";
import { Button, Dialog, DialogContent, Field, Input, LoadingState, Select } from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { docCall } from "../../../lib/docs-api";
import { docsText as t } from "../../../lib/docs-text";
import { uploadImage } from "../../../lib/upload-image";
import { DocSign, titleIn } from "../doc-sign";
import { useDocs } from "../docs-context";

/** What stands behind a search field, asked again 200 ms after the last letter. Null while the first answer is on its way. */
function useFound<T>(open: boolean, words: string, ask: (words: string) => Promise<T[]>): T[] | null {
  const [found, setFound] = useState<T[] | null>(null);
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!open) return setFound(null);
    let stale = false;
    const timer = setTimeout(
      async () => {
        const list = await latest.current(words.trim());
        if (!stale) setFound(list);
      },
      words ? 200 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, words]);
  return found;
}

const read = async <T,>(path: string): Promise<T | null> => {
  const res = await fetch(path).catch(() => null);
  return res?.ok ? ((await res.json()) as T) : null;
};

const rowClass =
  "flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-hover touch:min-h-tap";

/* ---------- A picture of Files ---------- */

export function PictureDialog({
  open,
  onClose,
  onChoose,
}: {
  open: boolean;
  onClose: () => void;
  onChoose: (picture: MediaView, alt: string) => void;
}) {
  const { csrfToken, canUpload } = useDocs();
  const [words, setWords] = useState("");
  const [chosen, setChosen] = useState<MediaView | null>(null);
  const [alt, setAlt] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const p = t.picture;
  const found = useFound(open, words, async (q) => {
    const list = await read<{ items: MediaView[] }>(`/api/media?type=image&q=${encodeURIComponent(q)}`);
    if (!list) setProblem(t.failed);
    return list?.items ?? [];
  });

  useEffect(() => {
    if (open) return;
    setWords("");
    setChosen(null);
    setProblem("");
  }, [open]);

  const choose = (m: MediaView) => {
    setChosen(m);
    setAlt(m.description);
  };

  async function upload(f: File) {
    setBusy(true);
    setProblem("");
    const added = await uploadImage(csrfToken, f, f.name);
    if ("media" in added) choose(added.media);
    else setProblem(added.message);
    setBusy(false);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={p.title}
        footer={
          chosen ? (
            <>
              <Button onClick={() => setChosen(null)}>{t.back}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChoose(chosen, alt.trim());
                  onClose();
                }}
              >
                {p.put}
              </Button>
            </>
          ) : undefined
        }
      >
        {chosen ? (
          <>
            <img
              src={chosen.thumbUrl ?? chosen.fileUrl}
              alt=""
              width={chosen.width ?? 320}
              height={chosen.height ?? 240}
              className="h-auto max-h-56 w-auto max-w-full rounded-md bg-surface-2 object-contain"
            />
            <Field id="doc-picture-alt" label={p.alt} help={p.altHelp}>
              <Input value={alt} maxLength={500} onChange={(e) => setAlt(e.target.value)} />
            </Field>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Input
                type="search"
                data-first=""
                aria-label={p.find}
                placeholder={p.find}
                value={words}
                className="min-w-40 flex-1"
                onChange={(e) => setWords(e.target.value)}
              />
              {canUpload ? (
                <>
                  <input
                    ref={file}
                    type="file"
                    tabIndex={-1}
                    aria-hidden
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void upload(f);
                    }}
                  />
                  <Button disabled={busy} onClick={() => file.current?.click()}>
                    {busy ? p.uploading : p.upload}
                  </Button>
                </>
              ) : null}
            </div>
            {problem ? (
              <p role="alert" className="text-sm text-crit">
                {problem}
              </p>
            ) : null}
            {found === null ? (
              <LoadingState what="pictures" />
            ) : found.length === 0 ? (
              <p className="text-text-2">{words.trim() ? p.none : p.empty}</p>
            ) : (
              <ul
                aria-label={p.title}
                className="m-0 grid max-h-[50vh] list-none grid-cols-3 gap-2 overflow-y-auto p-0.5"
              >
                {found.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => choose(m)}
                      className="grid w-full gap-1 rounded-md p-1 text-left hover:bg-hover"
                    >
                      <img
                        src={m.thumbUrl ?? m.fileUrl}
                        alt=""
                        width={160}
                        height={120}
                        className="aspect-4/3 w-full rounded-sm bg-surface-2 object-cover"
                      />
                      <span className="line-clamp-2 text-xs [overflow-wrap:anywhere]">
                        {m.description || m.fileName}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PictureWords({
  alt,
  onClose,
  onSave,
}: {
  /** The words now; null while the dialog is closed. */
  alt: string | null;
  onClose: () => void;
  onSave: (alt: string) => void;
}) {
  const [words, setWords] = useState("");
  useEffect(() => setWords(alt ?? ""), [alt]);
  const save = () => {
    onSave(words.trim());
    onClose();
  };
  return (
    <Dialog open={alt !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t.picture.editTitle}
        footer={
          <>
            <Button onClick={onClose}>{t.cancel}</Button>
            <Button variant="primary" onClick={save}>
              {t.picture.save}
            </Button>
          </>
        }
      >
        <Field id="doc-picture-words" label={t.picture.alt} help={t.picture.altHelp}>
          <Input
            data-first=""
            value={words}
            maxLength={500}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
        </Field>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- A doc or a post ---------- */

export function PickDialog({
  what,
  docId,
  onClose,
  onDoc,
  onPost,
}: {
  what: "docLink" | "post" | null;
  docId: string;
  onClose: () => void;
  onDoc: (doc: { id: string; title: string }) => void;
  onPost: (kind: "blog" | "social", id: string) => void;
}) {
  const { docs, csrfToken } = useDocs();
  const [words, setWords] = useState("");
  const p = t.pick;
  const found = useFound<{ key: string; title: string; table?: boolean; about: string; choose: () => void }>(
    what !== null,
    words,
    async (q) => {
      if (what === "post") {
        const list = await read<{ found: Found[] }>(`/api/search?q=${encodeURIComponent(q)}`);
        return (list?.found ?? [])
          .filter((f) => f.kind !== "doc")
          .map((f) => ({
            key: f.id,
            title: f.title || t.post.untitled,
            about: f.kind === "blog" ? p.blog : p.social,
            choose: () => onPost(f.kind as "blog" | "social", f.id),
          }));
      }
      const answer = q
        ? await docCall<{ found: FoundDoc[] }>(`?q=${encodeURIComponent(q)}`, csrfToken)
        : null;
      const list = answer
        ? answer.ok
          ? answer.data.found
          : []
        : [...docs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12);
      return list
        .filter((d) => d.id !== docId)
        .map((d) => ({
          key: d.id,
          title: titleIn(d),
          table: docs.some((x) => x.id === d.id && x.table),
          about: "excerpt" in d ? d.excerpt : "",
          choose: () => onDoc(d),
        }));
    },
  );
  useEffect(() => setWords(""), [what]);

  return (
    <Dialog open={what !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={what === "post" ? p.postTitle : p.docTitle}>
        <Input
          type="search"
          data-first=""
          aria-label={p.find}
          placeholder={p.find}
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
        {found === null ? (
          <LoadingState what={what === "post" ? "posts" : "docs"} />
        ) : found.length === 0 ? (
          <p className="text-text-2">
            {what === "post" ? (words.trim() ? p.noPost : p.emptyPost) : words.trim() ? p.noDoc : p.emptyDoc}
          </p>
        ) : (
          <ul className="m-0 grid max-h-[50vh] list-none gap-0.5 overflow-y-auto p-0.5">
            {found.map((f) => (
              <li key={f.key}>
                <button
                  type="button"
                  className={rowClass}
                  onClick={() => {
                    f.choose();
                    onClose();
                  }}
                >
                  {what === "docLink" ? <DocSign table={f.table} /> : null}
                  <span className="grid flex-1">
                    <span className="[overflow-wrap:anywhere]">{f.title}</span>
                    {f.about ? <span className="line-clamp-1 text-xs text-text-2">{f.about}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Ideas of the content plan ---------- */

const ALL = "all";

export function IdeasDialog({
  open,
  given,
  onClose,
  onChoose,
}: {
  open: boolean;
  /** What the block shows now, when it is changed. */
  given: Record<string, unknown> | null;
  onClose: () => void;
  onChoose: (filter: IdeaFilterRef) => void;
}) {
  const { apps } = useDocs();
  const [app, setApp] = useState(ALL);
  const [month, setMonth] = useState("");
  const [topic, setTopic] = useState("");
  const [needed, setNeeded] = useState(false);
  const p = t.ideas;

  useEffect(() => {
    if (!open) return;
    setApp((given?.app as string | null) ?? ALL);
    setMonth((given?.month as string | null) ?? "");
    setTopic((given?.topic as string | null) ?? "");
    setNeeded(false);
  }, [open, given]);

  const field = (id: string, label: string, control: Parameters<typeof Field>[0]["children"]): ReactNode => (
    <Field id={id} label={label}>
      {control}
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={p.title}
        footer={
          <>
            <Button onClick={onClose}>{t.cancel}</Button>
            <Button
              variant="primary"
              onClick={() => {
                const filter = {
                  app: app === ALL ? null : app,
                  month: month || null,
                  topic: topic.trim().toLowerCase() || null,
                };
                if (!filter.app && !filter.month && !filter.topic) return setNeeded(true);
                onChoose(filter);
                onClose();
              }}
            >
              {p.show}
            </Button>
          </>
        }
      >
        {apps.length > 0
          ? field(
              "doc-ideas-app",
              p.app,
              <Select
                value={app}
                onValueChange={setApp}
                options={[
                  { value: ALL, label: p.all },
                  ...apps.map((a) => ({ value: a.slug, label: a.name })),
                ]}
              />,
            )
          : null}
        {field(
          "doc-ideas-month",
          p.month,
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />,
        )}
        {field(
          "doc-ideas-topic",
          p.topic,
          <Input value={topic} maxLength={40} onChange={(e) => setTopic(e.target.value)} />,
        )}
        {needed ? (
          <p role="alert" className="text-sm text-crit">
            {p.needed}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
