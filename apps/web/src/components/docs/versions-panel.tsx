"use client";

import { toLocalInput } from "@studio/core/blog/time";
import type { DocNames } from "@studio/core/docs/names";
import type { DocJson } from "@studio/core/docs/schema";
import type { ValuesThen } from "@studio/core/docs/table/rows";
import type { VersionItem } from "@studio/core/docs/versions";
import { Button, ErrorState, LoadingState, Sheet, SheetContent } from "@studio/ui";
import { useCallback, useEffect, useState } from "react";
import { docCall } from "../../lib/docs-api";
import { cellWords } from "../../lib/docs-table/look";
import { docsText, momentWords } from "../../lib/docs-text";
import { tablesText } from "../../lib/tables-text";
import { useDocActions } from "./doc-actions";
import { useDocs } from "./docs-context";
import { DocReading } from "./editor/doc-reading";

const t = docsText.versions;
type Item = Omit<VersionItem, "createdAt"> & { createdAt: string };
type Read = { version: { title: string; body: DocJson }; names: DocNames; row: ValuesThen | null };
type Shown = Read & { item: Item };

/** Older texts of the doc: look at one, and bring it back. */
export function VersionsPanel({
  docId,
  open,
  locked,
  onClose,
  onBack,
}: {
  docId: string;
  open: boolean;
  locked: boolean;
  onClose: () => void;
  /** An older version is the text of the doc now. */
  onBack: () => void;
}) {
  const { csrfToken, timeZone, now } = useDocs();
  const act = useDocActions();
  const [versions, setVersions] = useState<Item[] | "failed" | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);

  const load = useCallback(async () => {
    setVersions(null);
    const answer = await docCall<{ versions: Item[] }>(`/${docId}/versions`, csrfToken);
    setVersions(answer.ok ? answer.data.versions : "failed");
  }, [docId, csrfToken]);

  useEffect(() => {
    if (!open) return;
    setShown(null);
    void load();
  }, [open, load]);

  const when = (item: Item) => momentWords(item.createdAt, timeZone, new Date(now));
  const who = (item: Item) => {
    const name = item.by ?? docsText.comments.somebody;
    return item.own ? t.own(name) : t.by(name);
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={t.title} side="right">
        {shown ? (
          <div className="grid gap-4 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => setShown(null)}>{t.list}</Button>
              {locked ? null : (
                <Button
                  variant="primary"
                  onClick={async () => {
                    const path = `/${docId}/versions/${shown.item.id}`;
                    if (!(await act.call(path, "POST", {}, t.isBack))) return;
                    onBack();
                    onClose();
                  }}
                >
                  {t.back}
                </Button>
              )}
            </div>
            <p className="text-sm text-text-2 first-letter:uppercase">
              {[when(shown.item), who(shown.item), locked ? t.lockedNote : ""].filter(Boolean).join(". ")}
            </p>
            {shown.version.title ? (
              <h3 className="font-display text-lg [overflow-wrap:anywhere]">{shown.version.title}</h3>
            ) : null}
            {shown.row ? <Values {...shown.row} /> : null}
            <DocReading key={shown.item.id} docId={docId} body={shown.version.body} names={shown.names} />
          </div>
        ) : (
          <div className="grid gap-3 p-4">
            <p className="text-text-2">{t.about}</p>
            {versions === null ? (
              <LoadingState what={t.loading} />
            ) : versions === "failed" ? (
              <ErrorState what={t.loading} onRetry={() => void load()} />
            ) : versions.length === 0 ? (
              <p>{t.empty}</p>
            ) : (
              <ul className="m-0 list-none divide-y divide-border p-0">
                {versions.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <div className="flex-1">
                      <p className="font-medium first-letter:uppercase">{when(item)}</p>
                      <p className="text-xs text-text-2">{who(item)}</p>
                    </div>
                    <Button
                      aria-label={`${t.show}: ${when(item)}`}
                      onClick={async () => {
                        const found = await act.call<Read>(`/${docId}/versions/${item.id}`, "GET", undefined);
                        if (found) setShown({ item, ...found });
                      }}
                    >
                      {t.show}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** What a row had in its table then. */
function Values({ columns, values, names }: ValuesThen) {
  const { timeZone } = useDocs();
  const today = toLocalInput(new Date(), timeZone).slice(0, 10);
  const had = columns
    .map((c) => ({ id: c.id, name: c.name, words: cellWords(c, { values, links: {} }, names, today) }))
    .filter((c) => c.words !== "");
  if (had.length === 0) return null;
  return (
    <dl
      aria-label={tablesText.values.label}
      className="m-0 grid grid-cols-[minmax(5rem,9rem)_minmax(0,1fr)] gap-x-3 gap-y-1 border-y border-border py-2 text-sm"
    >
      {had.map((c) => (
        <div key={c.id} className="contents">
          <dt className="text-text-2 [overflow-wrap:anywhere]">{c.name}</dt>
          <dd className="m-0 [overflow-wrap:anywhere]">{c.words}</dd>
        </div>
      ))}
    </dl>
  );
}
