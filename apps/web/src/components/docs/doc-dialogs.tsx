"use client";

import type { PostChange } from "@studio/core/docs/markdown";
import { Button, Dialog, DialogContent, Field, Input, Select, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { docCall } from "../../lib/docs-api";
import { docsText } from "../../lib/docs-text";
import { useDocActions } from "./doc-actions";
import { useDocs } from "./docs-context";
import { keysOf } from "./editor/block-menu";

type Props = {
  doc: { id: string; title: string };
  open: boolean;
  onClose: () => void;
  flush: () => Promise<boolean>;
};

export function TemplateDialog({ doc, onlyMe, open, onClose, flush }: Props & { onlyMe: boolean }) {
  const t = docsText.template;
  const act = useDocActions();
  const { show } = useToast();
  const [name, setName] = useState("");
  const [needed, setNeeded] = useState(false);
  useEffect(() => {
    if (open) setName(doc.title);
    setNeeded(false);
  }, [open, doc.title]);

  async function save() {
    const title = name.trim();
    if (!title) return setNeeded(true);
    await flush();
    const done = await act.call<{ replaced: boolean }>(`/${doc.id}/template`, "POST", {
      title,
      share: onlyMe,
    });
    if (!done) return;
    show({
      title: done.replaced ? docsText.said.replaced(title) : docsText.said.template(title),
      tone: "success",
    });
    onClose();
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t.title}
        description={onlyMe ? `${t.about} ${t.aboutMine}` : t.about}
        footer={
          <>
            <Button onClick={onClose}>{docsText.cancel}</Button>
            <Button variant="primary" onClick={() => void save()}>
              {onlyMe ? t.saveMine : t.save}
            </Button>
          </>
        }
      >
        <Field id="doc-template-name" label={t.name} error={needed ? t.needed : undefined}>
          <Input
            data-first=""
            value={name}
            maxLength={200}
            onChange={(e) => {
              setName(e.target.value);
              setNeeded(false);
            }}
            onKeyDown={(e) => e.key === "Enter" && void save()}
          />
        </Field>
      </DialogContent>
    </Dialog>
  );
}

/** Names what a post cannot have before the draft is made. */
export function ToPostDialog({ doc, open, onClose, flush }: Props) {
  const t = docsText.toPost;
  const { blogApps, csrfToken } = useDocs();
  const act = useDocActions();
  const { show } = useToast();
  const router = useRouter();
  const [app, setApp] = useState(blogApps[0]?.slug ?? "");
  const [changed, setChanged] = useState<PostChange[] | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !app) return;
    let stale = false;
    setChanged(null);
    setProblem("");
    void (async () => {
      await flush();
      const answer = await docCall<{ changed: PostChange[] }>(
        `/${doc.id}/to-post?app=${encodeURIComponent(app)}`,
        csrfToken,
      );
      if (stale) return;
      if (answer.ok) setChanged(answer.data.changed);
      else setProblem(answer.message);
    })();
    return () => void (stale = true);
    // `flush` is another function on every draw and always does the same.
  }, [open, app, doc.id, csrfToken]);

  async function make() {
    setBusy(true);
    const made = await act.call<{ id: string }>(`/${doc.id}/to-post`, "POST", { app });
    setBusy(false);
    if (!made) return;
    onClose();
    show({
      title: t.made,
      tone: "success",
      action: { label: t.open, altText: t.openAlt, onSelect: () => router.push(`/posts/${made.id}`) },
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t.title}
        description={blogApps.length > 0 ? t.about : t.noApps}
        footer={
          <>
            <Button onClick={onClose}>{docsText.cancel}</Button>
            <Button variant="primary" disabled={busy || changed === null} onClick={() => void make()}>
              {t.make}
            </Button>
          </>
        }
      >
        {blogApps.length > 1 ? (
          <Field id="doc-post-app" label={t.app}>
            <Select
              value={app}
              onValueChange={setApp}
              options={blogApps.map((a) => ({ value: a.slug, label: a.name }))}
            />
          </Field>
        ) : null}
        <div role="status" className="text-sm">
          {problem ? (
            <p className="text-crit">{problem}</p>
          ) : changed === null ? (
            blogApps.length > 0 ? (
              <p className="text-text-2">{t.checking}</p>
            ) : null
          ) : changed.length === 0 ? (
            <p>{t.fits}</p>
          ) : (
            <>
              <p>{t.changed}</p>
              <ul className="mt-1 list-disc pl-5">
                {changed.map((c) => (
                  <li key={c}>{t.changes[c]}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function KeysDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = docsText.keys;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t.title} description={t.about} size="wide">
        <dl className="m-0 grid divide-y divide-border">
          {t.rows.map(([keys, what]) => (
            <div key={keys} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-1.5">
              <dt className="font-medium">{open ? keysOf(keys) : keys}</dt>
              <dd className="m-0 text-text-2">{what}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
