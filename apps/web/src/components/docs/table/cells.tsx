"use client";

import { DOC_LIMITS } from "@studio/core/docs/schema";
import {
  NAME_COLUMN,
  postOf,
  readValue,
  TABLE_LIMITS,
  type CellValue,
  type Column,
} from "@studio/core/docs/table/columns";
import type { TableRow } from "@studio/core/docs/table/rows";
import { Badge, cn, Popover, PopoverAnchor, PopoverContent } from "@studio/ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { hrefOf } from "../../../lib/docs-editor/names";
import {
  cellWords,
  fieldWords,
  isTyped,
  personName,
  postLabel,
  siteLabel,
} from "../../../lib/docs-table/look";
import { tablesText as t } from "../../../lib/tables-text";
import { PostState } from "../post-state";
import { ChooseList } from "./choose-list";
import { useTable } from "./table-use";

/** One value of a row: as it is read, and as it is written. The same in a cell, on a card and on the page of a row. */

/** Where to go on when a cell was left. Null: somewhere else was pressed already. */
export type Leave = "stay" | "down" | "next" | "before" | null;

/** A cell of the grid, and the one that is written in. */
export const cellClass =
  "border-b border-r border-border px-2.5 py-1.5 text-left align-top font-normal " +
  "focus-visible:-outline-offset-2 touch:h-tap touch:py-2.5";

/** Stands for the outline of the field inside, which is as large as its words. */
export const OPEN = "outline-2 -outline-offset-2 outline-focus";

/** The first letters of a name on a round spot, as they stand beside a doc somebody has open. */
export function Person({ id }: { id: string }) {
  const { state } = useTable();
  const name = personName(id, state.names);
  const there = state.names.people[id]?.state !== "gone";
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5", !there && "text-text-2")}>
      {there ? (
        <span
          aria-hidden="true"
          className="grid size-5 flex-none place-items-center rounded-full bg-neutral-bg text-[10px] font-strong text-text"
        >
          {[...name][0]?.toUpperCase()}
        </span>
      ) : null}
      <span className="truncate">{name}</span>
    </span>
  );
}

/** A link inside a cell. It opens what it names, and a press beside it writes in the cell. */
function CellLink({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  const { go } = useTable();
  const inside = href.startsWith("/");
  return (
    <a
      href={href}
      data-open=""
      aria-label={label}
      draggable={false}
      {...(inside ? {} : { target: "_blank", rel: "noopener noreferrer" })}
      className={cn(
        "text-link underline decoration-border decoration-1 underline-offset-3 [overflow-wrap:anywhere] hover:decoration-current",
        // A finger gets 44 px around it, which takes no more room than before.
        "touch:relative touch:inline-block touch:max-w-full touch:align-top touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-3 touch:after:content-['']",
      )}
      onClick={(e) => {
        e.stopPropagation();
        if (!inside) return;
        e.preventDefault();
        go(href, e.metaKey || e.ctrlKey);
      }}
    >
      {children}
    </a>
  );
}

export function TickBox({
  column,
  row,
  reached = false,
}: {
  column: Column;
  row: TableRow;
  /** Tab stops at it. In a grid the cell around it takes the keys. */
  reached?: boolean;
}) {
  const { set, readOnly } = useTable();
  return (
    // A finger gets 44 px around the box, which takes no more room than before.
    <label
      className="inline-grid size-4 place-items-center align-middle touch:-m-3.5 touch:size-tap"
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="checkbox"
        tabIndex={reached ? 0 : -1}
        checked={row.values[column.id] === true}
        disabled={readOnly || row.locked}
        aria-label={`${column.name}, ${row.title || t.rows.untitled}`}
        className="size-4 accent-primary"
        onChange={(e) => void set(row, { values: { [column.id]: e.target.checked || null } })}
      />
    </label>
  );
}

/** A value to read. Nothing at all for an empty cell. */
export function CellShow({ column, row, short = false }: { column: Column; row: TableRow; short?: boolean }) {
  const { state, today } = useTable();
  if (column.kind === "tick") return <TickBox column={column} row={row} />;
  if (column.kind === "rows") {
    const linked = row.links[column.id];
    if (!linked || linked.total === 0) return null;
    const shown = linked.rows.slice(0, short ? 2 : 6);
    const more = linked.total - shown.length;
    return (
      <span className="flex flex-wrap gap-x-2 gap-y-0.5">
        {shown.map((r) => (
          <CellLink key={r.id} href={`/docs/${r.id}`}>
            {r.title || t.rows.untitled}
          </CellLink>
        ))}
        {more > 0 ? <span className="text-text-2">{t.cell.more(more)}</span> : null}
      </span>
    );
  }
  const value = row.values[column.id];
  if (value === undefined) return null;
  switch (column.kind) {
    case "choice":
    case "choices":
      return (
        <span className="flex flex-wrap gap-1">
          {[value].flat().map((id) => {
            const choice = column.choices?.find((c) => c.id === id);
            return choice ? (
              <Badge key={choice.id} tone={choice.tone} className="max-w-full">
                <span className="truncate">{choice.name}</span>
              </Badge>
            ) : null;
          })}
        </span>
      );
    case "person":
      return <Person id={value as string} />;
    case "link":
      return (
        <CellLink href={value as string} label={t.cell.openSite(value as string)}>
          <span className={cn("break-all", short && "line-clamp-1")}>{siteLabel(value as string)}</span>
        </CellLink>
      );
    case "post": {
      const { kind, id } = postOf(value as string);
      const found = state.names[kind][id];
      if (found?.state !== "ok")
        return <span className="text-text-2">{postLabel(value as string, state.names)}</span>;
      return (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <CellLink href={hrefOf(kind, id)}>{postLabel(value as string, state.names)}</CellLink>
          <PostState kind={kind} status={found.status} />
        </span>
      );
    }
    default:
      return (
        <span
          className={cn(
            "whitespace-pre-wrap [overflow-wrap:anywhere]",
            column.kind === "number" && "tabular-nums",
            short ? "line-clamp-2" : "line-clamp-4",
          )}
        >
          {cellWords(column, row, state.names, today)}
        </span>
      );
  }
}

/** Writes into the cell itself. What does not fit the column stays in the field, with the reason below it. */
function TypedField({
  column,
  row,
  start,
  onLeave,
  className,
}: {
  column: Column;
  row: TableRow;
  /** The key that was pressed on the cell. It takes the place of what was there. */
  start: string | null;
  onLeave: (leave: Leave) => void;
  className?: string;
}) {
  const { set } = useTable();
  const isName = column.id === NAME_COLUMN;
  const before = isName ? row.title : fieldWords(row.values[column.id]);
  const [words, setWords] = useState(start ?? before);
  const [problem, setProblem] = useState("");
  const field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const left = useRef(false);
  const wrong = useId();

  useEffect(() => {
    const it = field.current;
    if (!it) return;
    it.focus({ preventScroll: true });
    it.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (column.kind === "date") return;
    if (start === null && column.kind !== "text") it.select();
    else it.setSelectionRange(it.value.length, it.value.length);
  }, []);

  /** False: it does not fit, and the field stays open. */
  function save(): boolean {
    if (words === before) return true;
    if (isName) {
      void set(row, { title: words.replace(/\s+/g, " ").trim() });
      return true;
    }
    const read = readValue(column, words);
    if (!read.ok) {
      setProblem(read.message);
      return false;
    }
    if (read.value !== (row.values[column.id] ?? null))
      void set(row, { values: { [column.id]: read.value } });
    return true;
  }
  function leave(how: Leave, keep = true) {
    if (left.current || (keep && !save())) return;
    left.current = true;
    onLeave(how);
  }

  const shared = {
    ref: field,
    value: words,
    "aria-label": column.name,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": problem ? wrong : undefined,
    onChange: (e: { target: { value: string } }) => {
      setWords(e.target.value);
      setProblem("");
    },
    onBlur: () => leave(null),
    onKeyDown: (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.nativeEvent.stopImmediatePropagation();
        leave("stay", false);
      } else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        leave("down");
      } else if (e.key === "Tab") {
        e.preventDefault();
        leave(e.shiftKey ? "before" : "next");
      }
    },
  };
  const look =
    "w-full resize-none bg-transparent p-0 text-inherit outline-none focus-visible:outline-none touch:text-base";
  return (
    <div className={cn("grid gap-1", className)}>
      {column.kind === "text" ? (
        // The hidden copy sets the height, so the cell grows with the words.
        <div
          data-value={words}
          className="grid after:invisible after:whitespace-pre-wrap after:[grid-area:1/1] after:[overflow-wrap:anywhere] after:content-[attr(data-value)_'_'] touch:after:text-base"
        >
          <textarea
            {...shared}
            rows={1}
            maxLength={isName ? DOC_LIMITS.title : TABLE_LIMITS.text}
            className={cn(look, "overflow-hidden [grid-area:1/1] [overflow-wrap:anywhere]")}
          />
        </div>
      ) : (
        <input
          {...shared}
          type={column.kind === "date" ? "date" : "text"}
          inputMode={column.kind === "number" ? "decimal" : column.kind === "link" ? "url" : undefined}
          autoComplete="off"
          className={cn(look, column.kind === "number" && "tabular-nums")}
        />
      )}
      {problem ? (
        <p id={wrong} role="alert" className="text-xs font-medium text-crit">
          {problem} <span className="font-normal">{t.cell.wrongKeep}</span>
        </p>
      ) : null}
    </div>
  );
}

/** Whatever changes a value: a field in the cell, or a list below it. */
export function CellEditor({
  column,
  row,
  start,
  onLeave,
}: {
  column: Column;
  row: TableRow;
  start: string | null;
  onLeave: (leave: Leave) => void;
}) {
  if (isTyped(column.kind)) return <TypedField column={column} row={row} start={start} onLeave={onLeave} />;
  return (
    <Popover open onOpenChange={(open) => !open && onLeave("stay")}>
      <PopoverAnchor asChild>
        <div className="min-h-5 w-full">
          <CellShow column={column} row={row} />
        </div>
      </PopoverAnchor>
      <PopoverContent
        aria-label={column.name}
        sideOffset={10}
        className="w-[min(20rem,calc(100vw-1.5rem))]"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <ChooseList column={column} row={row} start={start} onDone={() => onLeave("stay")} />
      </PopoverContent>
    </Popover>
  );
}

/** The one value a cell gets when a key empties it. */
export const nothing = (column: Column): { values: Record<string, CellValue | null> } => ({
  values: { [column.id]: null },
});
