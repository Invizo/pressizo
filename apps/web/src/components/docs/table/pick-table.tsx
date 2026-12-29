"use client";

import { Dialog, DialogContent, Input } from "@studio/ui";
import { useEffect, useState } from "react";
import { docsText } from "../../../lib/docs-text";
import { tablesText as t } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";

/** Asks for one of the tables that are there. */
export function PickTable({
  open,
  title,
  about,
  but,
  onClose,
  onChoose,
}: {
  open: boolean;
  title: string;
  about?: string;
  /** Not offered: the table itself. */
  but?: string;
  onClose: () => void;
  onChoose: (id: string) => void;
}) {
  const { docs, pathOf } = useDocs();
  const [words, setWords] = useState("");
  useEffect(() => setWords(""), [open]);
  const tables = docs.filter((d) => d.table && d.id !== but);
  const found = tables.filter((d) =>
    (d.title || t.untitled).toLowerCase().includes(words.trim().toLowerCase()),
  );
  const take = (id: string) => {
    onChoose(id);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} description={about}>
        {tables.length === 0 ? (
          <p>{t.columns.otherNone}</p>
        ) : (
          <>
            <Input
              type="search"
              data-first=""
              aria-label={t.columns.otherFind}
              placeholder={t.columns.otherFind}
              value={words}
              onChange={(e) => setWords(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing || !words.trim() || !found[0]) return;
                e.preventDefault();
                take(found[0].id);
              }}
            />
            {found.length === 0 ? (
              <p className="text-text-2">{t.columns.otherNoneFound}</p>
            ) : (
              <ul className="m-0 grid max-h-[50vh] list-none gap-0.5 overflow-y-auto p-0.5">
                {found.map((d) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      className="grid min-h-9 w-full content-center rounded-md px-2 py-1 text-left hover:bg-hover touch:min-h-tap"
                      onClick={() => take(d.id)}
                    >
                      <span className="[overflow-wrap:anywhere]">{d.title || t.untitled}</span>
                      <span className="text-xs text-text-2 empty:hidden">
                        {pathOf(d.id)
                          .map((p) => p.title || docsText.untitled)
                          .join(" / ")}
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
