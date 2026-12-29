"use client";

import {
  Button,
  ChevronRightIcon,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  LockIcon,
  MoreIcon,
  PlusIcon,
} from "@studio/ui";
import type { FoundDoc } from "@studio/core/docs/docs";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { docCall } from "../../lib/docs-api";
import { docsText } from "../../lib/docs-text";
import { tablesText } from "../../lib/tables-text";
import { DeletedDocs } from "./deleted-docs";
import { MoveDialog } from "./move-dialog";
import { useDocActions } from "./doc-actions";
import { DocSign, titleIn } from "./doc-sign";
import { useDocs, type DocItem } from "./docs-context";

const t = docsText.tree;
const OPEN_KEY = "studio-docs-open";

function readOpen(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

const quietButton =
  "grid size-7 flex-none cursor-pointer place-items-center rounded-md text-text-2 hover:bg-pressed hover:text-text touch:size-tap";
/** Out of the way until the row is used. On a touch screen there is no pointer to bring it, so it always shows. */
const onUse =
  "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 touch:opacity-100";

/** The docs as a tree: what the member pinned, those of the team, and their own. */
export function DocTree({ className }: { className?: string }) {
  const { docs, childrenOf, pathOf, newDoc, csrfToken } = useDocs();
  const current = usePathname().split("/")[2] ?? null;
  const [open, setOpen] = useState<string[]>([]);
  const [words, setWords] = useState("");
  const [found, setFound] = useState<FoundDoc[] | null>(null);
  const [moving, setMoving] = useState<DocItem | null>(null);
  const [bin, setBin] = useState(false);

  useEffect(() => setOpen(readOpen()), []);

  useEffect(() => {
    const asked = words.trim();
    if (!asked) {
      setFound(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      const answer = await docCall<{ found: FoundDoc[] }>(`?q=${encodeURIComponent(asked)}`, csrfToken);
      if (!stale) setFound(answer.ok ? answer.data.found : []);
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [words, csrfToken]);

  // The way to the open doc is always unfolded.
  const way = useMemo(() => new Set(current ? pathOf(current).map((d) => d.id) : []), [current, pathOf]);
  const isOpen = (id: string) => open.includes(id) || way.has(id);

  function fold(id: string) {
    const next = isOpen(id) ? open.filter((o) => o !== id) : [...open, id];
    setOpen(next);
    localStorage.setItem(OPEN_KEY, JSON.stringify(next));
  }

  const row = (doc: DocItem, deep: number, flat = false) => {
    const inside = flat ? [] : childrenOf(doc.id);
    const unfolded = inside.length > 0 && isOpen(doc.id);
    return (
      <li key={doc.id}>
        <TreeRow
          doc={doc}
          deep={deep}
          current={doc.id === current}
          unfolded={inside.length > 0 ? unfolded : null}
          onFold={() => fold(doc.id)}
          onMove={() => setMoving(doc)}
        />
        {unfolded ? (
          <ul className="m-0 grid list-none gap-0.5 p-0 pt-0.5">{inside.map((d) => row(d, deep + 1))}</ul>
        ) : null}
      </li>
    );
  };

  const group = (label: string, list: DocItem[], add?: () => void, flat = false, empty?: string) =>
    list.length === 0 && !empty ? null : (
      <section aria-label={label}>
        <div className="flex min-h-7 items-center pl-2">
          <h2 className="flex-1 font-sans text-xs font-medium text-text-2">{label}</h2>
          {add ? (
            <button type="button" className={quietButton} aria-label={t.newMine} onClick={add}>
              <PlusIcon size={16} />
            </button>
          ) : null}
        </div>
        {list.length > 0 ? (
          <ul className="m-0 grid list-none gap-0.5 p-0">{list.map((d) => row(d, 0, flat))}</ul>
        ) : (
          <p className="px-2 py-1 text-text-2">{empty}</p>
        )}
      </section>
    );

  const top = childrenOf(null);
  return (
    <nav aria-label={t.label} className={cn("grid content-start gap-3", className)} data-print-hide="">
      <Input
        type="search"
        aria-label={t.find}
        placeholder={t.find}
        value={words}
        onChange={(e) => setWords(e.target.value)}
      />
      {words.trim() ? (
        <section aria-label={t.find}>
          <p role="status" className="px-2 py-1 text-xs font-medium text-text-2">
            {found ? t.found(found.length) : ""}
          </p>
          <ul className="m-0 grid list-none gap-0.5 p-0">
            {(found ?? []).map((d) => (
              <li key={d.id}>
                <Link
                  href={`/docs/${d.id}`}
                  onClick={() => setWords("")}
                  className="grid rounded-md px-2 py-1.5 text-text no-underline hover:bg-hover touch:min-h-tap touch:content-center"
                >
                  <span className="font-medium [overflow-wrap:anywhere]">{d.title || docsText.untitled}</span>
                  {d.rowOf === null ? null : (
                    <span className="text-xs text-text-2">
                      {docsText.deleted.rowOf(d.rowOf || tablesText.untitled)}
                    </span>
                  )}
                  {d.excerpt ? <span className="line-clamp-2 text-xs text-text-2">{d.excerpt}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          {group(
            t.pinned,
            docs.filter((d) => d.pinned),
            undefined,
            true,
          )}
          {group(
            t.team,
            top.filter((d) => !d.privateToMe),
            undefined,
            false,
            t.teamEmpty,
          )}
          {group(
            t.mine,
            top.filter((d) => d.privateToMe),
            () => void newDoc({ privateToMe: true }),
            false,
            t.mineEmpty,
          )}
        </>
      )}
      <div className="grid justify-items-start gap-1 pl-1">
        <Button variant="plain" onClick={() => void newDoc()}>
          <PlusIcon size={16} />
          {t.newDoc}
        </Button>
        <Button variant="plain" onClick={() => void newDoc({ table: true })}>
          <PlusIcon size={16} />
          {t.newTable}
        </Button>
        <Button variant="plain" className="font-normal text-text-2" onClick={() => setBin(true)}>
          {t.deleted}
        </Button>
      </div>
      <MoveDialog doc={moving} onClose={() => setMoving(null)} />
      <DeletedDocs open={bin} onOpenChange={setBin} />
    </nav>
  );
}

function TreeRow({
  doc,
  deep,
  current,
  unfolded,
  onFold,
  onMove,
}: {
  doc: DocItem;
  deep: number;
  current: boolean;
  /** Null when nothing is inside. */
  unfolded: boolean | null;
  onFold: () => void;
  onMove: () => void;
}) {
  const { newDoc, childrenOf } = useDocs();
  const act = useDocActions();
  const m = docsText.menu;
  const title = titleIn(doc);
  const siblings = childrenOf(doc.parentId).filter((d) => d.privateToMe === doc.privateToMe);
  const at = siblings.findIndex((d) => d.id === doc.id);
  return (
    <div
      style={{ paddingLeft: deep * 14 }}
      className={cn(
        "group/row flex items-center rounded-md",
        current ? "bg-nav-on font-strong" : "hover:bg-hover",
      )}
    >
      {unfolded === null ? (
        <span className="grid size-7 flex-none place-items-center text-text-2 touch:size-9">
          <DocSign table={doc.table} />
        </span>
      ) : (
        <button
          type="button"
          aria-expanded={unfolded}
          aria-label={t.open(title)}
          onClick={onFold}
          className={quietButton}
        >
          <ChevronRightIcon
            size={16}
            className={cn(
              "transition-transform duration-(--motion-fast) motion-reduce:transition-none",
              unfolded && "rotate-90",
            )}
          />
        </button>
      )}
      <Link
        href={`/docs/${doc.id}`}
        aria-current={current ? "page" : undefined}
        className="flex min-h-8 flex-1 items-center gap-1.5 py-1 text-text no-underline [overflow-wrap:anywhere] touch:min-h-tap"
      >
        <span>{title}</span>
        {doc.locked ? <LockIcon size={14} className="flex-none text-text-2" /> : null}
      </Link>
      <button
        type="button"
        aria-label={t.newInside(title)}
        className={cn(quietButton, onUse, "phone:hidden")}
        onClick={() => void newDoc({ parentId: doc.id })}
      >
        <PlusIcon size={16} />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={t.more(title)} className={cn(quietButton, onUse)}>
            <MoreIcon size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => void newDoc({ parentId: doc.id })}>{m.inside}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void newDoc({ parentId: doc.id, table: true })}>
            {m.tableInside}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void act.pin(doc, !doc.pinned)}>
            {doc.pinned ? m.unpin : m.pin}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={at <= 0 || doc.locked}
            onSelect={() => void act.place(doc, siblings[at - 1]!.id)}
          >
            {m.up}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={at === siblings.length - 1 || doc.locked}
            onSelect={() => void act.place(doc, siblings[at + 2]?.id ?? null)}
          >
            {m.down}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={doc.locked} onSelect={onMove}>
            {m.move}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void act.copy(doc)}>{m.copy}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={doc.locked}
            className="data-[disabled]:text-text-2 text-crit"
            onSelect={() => void act.remove(doc)}
          >
            {m.delete}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
