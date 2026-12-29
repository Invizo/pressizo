"use client";

import { DOC_LIMITS } from "@studio/core/docs/schema";
import type { TableInfo } from "@studio/core/docs/table/tables";
import { ChevronRightIcon, TableIcon, useToast } from "@studio/ui";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { docCall } from "../../../lib/docs-api";
import { tablePort } from "../../../lib/docs-table/port";
import { TableStore } from "../../../lib/docs-table/store";
import { tablesText as t } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";
import { TableGone, TableView } from "../table/table-view";
import { useEditorUse } from "./editor-use";

const lastView = (table: string) => `studio-table-view:${table}`;

/** Tables that were just made here. The first thing they need is a name. */
const fresh = new Set<string>();
export const nameFirst = (table: string) => void fresh.add(table);

/** A table in a text. It is the same table wherever it stands, and what is changed here is changed everywhere. */
export function TableBlock({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const { id, table, view } = node.attrs as { id: string | null; table: string; view: string | null };
  const { go, reading, names } = useEditorUse();
  const { csrfToken, titleOf, docs } = useDocs();
  const wrap = (children: ReactNode) => (
    <NodeViewWrapper
      id={id ? `b-${id}` : undefined}
      contentEditable={false}
      data-own-links=""
      className="whitespace-normal"
    >
      {children}
    </NodeViewWrapper>
  );
  // An older version of a text shows where a table stood. Its rows are those of today, so they are not shown there.
  if (reading)
    return wrap(
      docs.some((d) => d.id === table) ? (
        <a
          href={`/docs/${table}`}
          className="-mx-1.5 flex min-h-8 items-center gap-2 rounded-md px-1.5 py-1 font-medium text-text no-underline hover:bg-hover touch:min-h-tap"
          onClick={(e) => {
            e.preventDefault();
            go(`/docs/${table}`, e.metaKey || e.ctrlKey);
          }}
        >
          <TableIcon size={18} className="flex-none text-text-2" />
          <span className="underline decoration-border decoration-1 underline-offset-4 [overflow-wrap:anywhere]">
            {titleOf(table)}
          </span>
        </a>
      ) : (
        <TableGone />
      ),
    );
  return wrap(
    <TableView
      make={() =>
        new TableStore(tablePort(table, csrfToken), { view: sessionStorage.getItem(lastView(table)) ?? view })
      }
      go={go}
      first={view}
      onFirst={editor.isEditable ? (next) => updateAttributes({ view: next }) : undefined}
      onView={(next) => sessionStorage.setItem(lastView(table), next)}
      onLeave={() => {
        const at = getPos();
        if (at === undefined) return;
        editor.commands.setNodeSelection(at);
        editor.view.focus();
      }}
      head={(info) => <Head table={info} go={go} />}
      gone={<TableGone />}
      whenBack={(ask) => names.whenSaved(ask)}
    />,
  );
}

function Head({ table, go }: { table: TableInfo; go: (href: string, newTab?: boolean) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <TableTitle table={table} />
      <a
        href={`/docs/${table.id}`}
        draggable={false}
        data-print-hide=""
        className="inline-flex min-h-7 flex-none items-center gap-0.5 text-sm font-medium text-link underline underline-offset-3 hover:no-underline touch:min-h-tap"
        onClick={(e) => {
          e.preventDefault();
          go(`/docs/${table.id}`, e.metaKey || e.ctrlKey);
        }}
      >
        {t.open}
        <ChevronRightIcon size={14} />
      </a>
    </div>
  );
}

/** The name of the table, written where it stands. It is the title of its page too. */
function TableTitle({ table }: { table: TableInfo }) {
  const { csrfToken, patch } = useDocs();
  const { show } = useToast();
  const [title, setTitle] = useState(table.title);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== field.current) setTitle(table.title);
  }, [table.title]);
  useEffect(() => {
    if (fresh.delete(table.id)) field.current?.focus();
  }, [table.id]);
  async function save() {
    const next = title.trim().replace(/\s+/g, " ");
    if (next === table.title) return;
    const done = await docCall(`/${table.id}`, csrfToken, { method: "PATCH", body: { title: next } });
    if (done.ok) return patch(table.id, { title: next });
    setTitle(table.title);
    show({ title: done.message, tone: "error", group: "table" });
  }
  return (
    <input
      ref={field}
      value={title}
      readOnly={table.locked}
      maxLength={DOC_LIMITS.title}
      placeholder={t.untitled}
      aria-label={t.titleLabel}
      className="-mx-1 min-h-8 min-w-40 flex-1 rounded-sm bg-transparent px-1 font-sans text-md font-strong text-text placeholder:text-text-2 focus-visible:-outline-offset-2 touch:min-h-tap"
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          const next = e.currentTarget
            .closest("[data-own-links]")
            ?.querySelector<HTMLElement>('[role="grid"] [data-row] > [tabindex="0"], [data-new-row]');
          if (next) next.focus();
          else e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setTitle(table.title);
        }
      }}
    />
  );
}
