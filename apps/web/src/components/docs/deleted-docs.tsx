"use client";

import type { DeletedDoc } from "@studio/core/docs/docs";
import { Button, Dialog, DialogContent, ErrorState, LoadingState } from "@studio/ui";
import { useCallback, useEffect, useState } from "react";
import { docCall } from "../../lib/docs-api";
import { dayWords, docsText } from "../../lib/docs-text";
import { tablesText } from "../../lib/tables-text";
import { useDocActions } from "./doc-actions";
import { useDocs } from "./docs-context";

const t = docsText.deleted;
type Item = Omit<DeletedDoc, "deletedAt"> & { deletedAt: string };

export function DeletedDocs({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { csrfToken, timeZone } = useDocs();
  const act = useDocActions();
  const [items, setItems] = useState<Item[] | "failed" | null>(null);

  const load = useCallback(async () => {
    setItems(null);
    const answer = await docCall<{ docs: Item[] }>("/deleted", csrfToken);
    setItems(answer.ok ? answer.data.docs : "failed");
  }, [csrfToken]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t.title} description={t.about}>
        {items === null ? (
          <LoadingState what={t.title.toLowerCase()} rows={2} />
        ) : items === "failed" ? (
          <ErrorState what={t.title.toLowerCase()} onRetry={() => void load()} />
        ) : items.length === 0 ? (
          <p>{t.empty}</p>
        ) : (
          <ul className="m-0 list-none divide-y divide-border p-0">
            {items.map((d) => {
              const title = d.title || docsText.untitled;
              return (
                <li key={d.id} className="flex items-center gap-3 py-2">
                  <div className="flex-1">
                    <p className="font-medium [overflow-wrap:anywhere]">{title}</p>
                    <p className="text-xs text-text-2">
                      {[
                        d.rowOf === null ? "" : t.rowOf(d.rowOf || tablesText.untitled),
                        t.when(dayWords(d.deletedAt, timeZone, new Date())),
                        t.inside(d.inside),
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                  </div>
                  <Button
                    aria-label={t.backLabel(title)}
                    onClick={async () => {
                      if (await act.back({ ...d, parentId: null })) void load();
                    }}
                  >
                    {t.back}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
