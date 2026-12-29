"use client";

import { Button, cn, Dialog, DialogContent, Input } from "@studio/ui";
import { useEffect, useState } from "react";
import { docsText } from "../../lib/docs-text";
import { useDocActions } from "./doc-actions";
import { DocSign, titleIn } from "./doc-sign";
import { useDocs, type DocItem } from "./docs-context";

const t = docsText.move;
type Place = { id: string | null; title: string; table?: boolean; deep: number; privateToMe: boolean };

/** Asks where a doc goes. It and what is inside it are not offered, because it cannot go into itself. */
export function MoveDialog({
  doc,
  onClose,
}: {
  doc: (Pick<DocItem, "id" | "title" | "parentId" | "privateToMe"> & { table?: boolean }) | null;
  onClose: () => void;
}) {
  const { childrenOf, insideOf } = useDocs();
  const [words, setWords] = useState("");
  const [sharing, setSharing] = useState<Place | null>(null);
  const act = useDocActions();
  const { reload } = useDocs();

  useEffect(() => {
    setWords("");
    setSharing(null);
  }, [doc]);

  if (!doc) return null;
  const title = titleIn(doc);
  const out = new Set([doc.id, ...insideOf(doc.id).map((d) => d.id)]);
  const tree = (parentId: string | null, deep: number, mine: boolean): Place[] =>
    childrenOf(parentId)
      .filter((d) => !out.has(d.id) && (parentId !== null || d.privateToMe === mine))
      .flatMap((d) => [
        { id: d.id, title: titleIn(d), table: d.table, deep, privateToMe: d.privateToMe },
        ...tree(d.id, deep + 1, mine),
      ]);
  const places: Place[] = [
    { id: null, title: t.top, deep: 0, privateToMe: false },
    ...tree(null, 1, false),
    { id: null, title: t.topMine, deep: 0, privateToMe: true },
    ...tree(null, 1, true),
  ];
  const asked = words.trim().toLowerCase();
  const shown = asked
    ? places.filter((p) => p.title.toLowerCase().includes(asked)).map((p) => ({ ...p, deep: 0 }))
    : places;
  const isHere = (p: Place) => p.id === doc.parentId && (p.id !== null || p.privateToMe === doc.privateToMe);

  async function go(place: Place, share = false) {
    if (!doc) return;
    if (doc.privateToMe && !place.privateToMe && !share) return setSharing(place);
    // At the top it is the kind of the doc that says where it stands, so that is what changes.
    const done =
      place.id === null && place.privateToMe !== doc.privateToMe
        ? await act.keepForMe(doc, place.privateToMe)
        : (await act.call(
            `/${doc.id}/move`,
            "POST",
            { parentId: place.id, share },
            docsText.said.moved(place.id === null ? place.title.toLowerCase() : place.title),
          )) !== null;
    if (done) onClose();
    else setSharing(null);
    await reload();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {sharing ? (
        <DialogContent
          title={t.shareTitle}
          description={t.shareBody(title, out.size - 1)}
          footer={
            <>
              <Button onClick={() => setSharing(null)}>{docsText.cancel}</Button>
              <Button variant="primary" onClick={() => void go(sharing, true)}>
                {t.share}
              </Button>
            </>
          }
        />
      ) : (
        <DialogContent title={t.title(title)}>
          <Input
            type="search"
            data-first=""
            aria-label={t.find}
            placeholder={t.find}
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
          <ul aria-label={t.label} className="m-0 grid max-h-[50vh] list-none gap-0.5 overflow-y-auto p-0.5">
            {shown.map((p) => (
              <li key={p.id ?? (p.privateToMe ? "mine" : "team")}>
                <button
                  type="button"
                  disabled={isHere(p)}
                  aria-current={isHere(p) ? "true" : undefined}
                  onClick={() => void go(p)}
                  style={{ paddingLeft: 8 + p.deep * 16 }}
                  className={cn(
                    "flex min-h-8 w-full items-center gap-2 rounded-md pr-2 text-left hover:bg-hover touch:min-h-tap",
                    "disabled:bg-nav-on disabled:text-text",
                    p.id === null && "font-medium",
                  )}
                >
                  {p.id === null ? null : <DocSign table={p.table} />}
                  <span className="[overflow-wrap:anywhere]">{p.title}</span>
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 ? <p className="text-text-2">{t.none}</p> : null}
        </DialogContent>
      )}
    </Dialog>
  );
}
