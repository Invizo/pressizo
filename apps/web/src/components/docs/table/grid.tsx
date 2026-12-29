"use client";

import { NAME_COLUMN, readValue, type Column, type ColumnKind } from "@studio/core/docs/table/columns";
import type { TableRow } from "@studio/core/docs/table/rows";
import type { Sort } from "@studio/core/docs/table/views";
import { ArrowDownIcon, ArrowUpIcon, Button, cn, DocIcon, PlusIcon } from "@studio/ui";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { cellWords, isTyped, nextSpot, numberLabel, type Spot } from "../../../lib/docs-table/look";
import { tablesText as t } from "../../../lib/tables-text";
import { cellClass, CellEditor, CellShow, nothing, OPEN, type Leave } from "./cells";
import { AddColumn, ColumnMenu, ColumnName } from "./column-menu";
import { NewRow } from "./new-row";
import { RowTools } from "./row-tools";
import { Sideways } from "./sideways";
import { useTable } from "./table-use";

/** The rows as a table to write in. Every cell can be reached and changed with the keyboard alone. */

export const NAME: Column = { id: NAME_COLUMN, kind: "text", name: t.columns.name };

const WIDTH: Record<ColumnKind, number> = {
  text: 14,
  number: 8,
  choice: 9,
  choices: 12,
  person: 11,
  date: 9.5,
  tick: 6,
  link: 12,
  post: 16,
  rows: 12,
};

type Editing = Spot & { start: string | null };

export function Grid({
  columns,
  sort,
  total,
  sums,
  onFilter,
  onLeave,
}: {
  /** Those the view shows. */
  columns: Column[];
  sort: Sort | null;
  total: number;
  sums: Record<string, number>;
  onFilter: (column: Column) => void;
  /** Escape on a cell, where there is a text around the table to go back to. */
  onLeave?: () => void;
}) {
  const { state, store, table, readOnly, today, set, go } = useTable();
  const { rows, apart, names } = state;
  const [active, setActive] = useState<Spot | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Counts the lines for a new row, so each one starts empty. Null while there is none. */
  const [adding, setAdding] = useState<number | null>(null);
  /** The column whose head gets the focus, once a dialog or a field there is gone. */
  const [head, setHead] = useState<string | null>(null);
  const grid = useRef<HTMLTableElement>(null);
  const newRow = useRef<HTMLButtonElement>(null);
  const focusOn = useRef<Spot | null>(null);
  const focused = useRef(false);
  const hint = useId();

  const all = [NAME, ...columns];
  const rowIds = rows.map((r) => r.id);
  const columnIds = all.map((c) => c.id);
  const here =
    active && rowIds.includes(active.row) && columnIds.includes(active.column)
      ? active
      : rows[0]
        ? { row: rows[0].id, column: NAME_COLUMN }
        : null;

  const cellAt = useCallback(
    (spot: Spot) =>
      grid.current?.querySelector<HTMLElement>(
        `[data-row="${CSS.escape(spot.row)}"] > [data-column="${CSS.escape(spot.column)}"]`,
      ) ?? null,
    [],
  );

  useEffect(() => store.hold(editing !== null), [store, editing]);
  useEffect(() => () => store.hold(false), [store]);

  // The focus goes where a key led, and stays on its cell when the rows come back in another order.
  useLayoutEffect(() => {
    const wanted = focusOn.current;
    focusOn.current = null;
    const lost = focused.current && document.activeElement === document.body ? here : null;
    const cell = wanted ? cellAt(wanted) : lost ? cellAt(lost) : null;
    if (!cell) return;
    cell.focus({ preventScroll: true });
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  useEffect(() => {
    if (!head) return;
    const timer = setTimeout(() => {
      setHead(null);
      grid.current?.querySelector<HTMLElement>(`[data-head="${CSS.escape(head)}"] button`)?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [head]);

  const goTo = (spot: Spot) => {
    focusOn.current = spot;
    setActive({ ...spot });
  };

  const latest = useRef({ all, readOnly, set, rowIds, columnIds });
  latest.current = { all, readOnly, set, rowIds, columnIds };

  const find = useCallback(
    (spot: Spot) => {
      // From the store: a row that was just made can be asked for before it is drawn.
      const row = store.get().rows.find((r) => r.id === spot.row);
      const column = latest.current.all.find((c) => c.id === spot.column);
      return row && column ? { row, column } : null;
    },
    [store],
  );

  const write = useCallback(
    (spot: Spot, start: string | null = null) => {
      const it = find(spot);
      setActive(spot);
      if (!it || latest.current.readOnly || it.row.locked) return;
      if (it.column.kind === "tick")
        void latest.current.set(it.row, {
          values: { [it.column.id]: it.row.values[it.column.id] === true ? null : true },
        });
      else setEditing({ ...spot, start });
    },
    [find],
  );

  const leave = useCallback((from: Spot, how: Leave) => {
    setEditing((now) => (now?.row === from.row && now.column === from.column ? null : now));
    if (how === null) return;
    const { rowIds: r, columnIds: c } = latest.current;
    const key = { stay: "", down: "ArrowDown", next: "Tab", before: "ShiftTab" }[how];
    const to = nextSpot(key, from, r, c);
    // Below the last row stands the button for the next one, so rows can be written one after the other.
    if (how === "down" && !to && newRow.current) return newRow.current.focus();
    focusOn.current = to ?? from;
    setActive(to ?? { ...from });
  }, []);

  const spotOf = (target: EventTarget | null): { spot: Spot; cell: HTMLElement } | null => {
    if (!(target instanceof Element) || !grid.current?.contains(target)) return null;
    const cell = target.closest<HTMLElement>("[data-column]");
    const row = cell?.closest<HTMLElement>("[data-row]")?.dataset.row;
    return cell && row ? { spot: { row, column: cell.dataset.column! }, cell } : null;
  };

  function click(e: MouseEvent) {
    const at = spotOf(e.target);
    if (!at || (e.target as Element).closest("a, button, input, textarea")) return;
    write(at.spot);
  }

  function keys(e: KeyboardEvent) {
    const at = spotOf(e.target);
    if (!at || e.target !== at.cell || e.nativeEvent.isComposing) return;
    const { spot, cell } = at;
    const it = find(spot);
    if (!it) return;
    const mod = e.metaKey || e.ctrlKey;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "Enter" && mod) {
      done();
      if (spot.column === NAME_COLUMN) go(`/docs/${spot.row}`);
      else cell.querySelector<HTMLElement>("[data-open]")?.click();
    } else if (e.key === "Enter" || e.key === "F2" || e.key === " ") {
      done();
      write(spot);
    } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      done();
      cell.closest("tr")?.querySelector<HTMLElement>("[data-row-menu]")?.focus();
    } else if (e.key === "Escape" && onLeave) {
      done();
      onLeave();
    } else if (e.key === "Backspace" || e.key === "Delete") {
      done();
      if (readOnly || it.row.locked || it.column.kind === "rows") return;
      if (spot.column === NAME_COLUMN) write(spot, "");
      else if (it.row.values[spot.column] !== undefined) void set(it.row, nothing(it.column));
    } else if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") {
      if (e.altKey || (mod && e.key.startsWith("Arrow"))) return;
      done();
      const to = nextSpot(e.key, spot, rowIds, columnIds, mod);
      if (to) goTo(to);
      else if (e.key === "ArrowDown") newRow.current?.focus();
    } else if (e.key.length === 1 && !mod && !e.altKey) {
      done();
      write(spot, it.column.kind === "date" ? null : e.key);
    }
  }

  function copy(e: ClipboardEvent) {
    const at = spotOf(e.target);
    const it = at && e.target === at.cell ? find(at.spot) : null;
    if (!it) return;
    e.preventDefault();
    e.stopPropagation();
    const value = it.row.values[it.column.id];
    // Numbers and days are copied as they are typed, so they can be pasted into another cell or sheet.
    const words =
      it.column.id === NAME_COLUMN
        ? it.row.title
        : isTyped(it.column.kind)
          ? String(value ?? "")
          : cellWords(it.column, it.row, names, today);
    e.clipboardData.setData("text/plain", words);
  }
  function paste(e: ClipboardEvent) {
    const at = spotOf(e.target);
    const it = at && e.target === at.cell ? find(at.spot) : null;
    if (!it) return;
    e.preventDefault();
    e.stopPropagation();
    if (readOnly || it.row.locked) return;
    const words = e.clipboardData.getData("text/plain").trim();
    if (it.column.id === NAME_COLUMN) return void set(it.row, { title: words.replace(/\s+/g, " ") });
    const read = readValue(it.column, words);
    if (read.ok) void set(it.row, { values: { [it.column.id]: read.value } });
    // The field opens with the words and says what is wrong with them.
    else if (isTyped(it.column.kind)) write(at!.spot, words);
  }

  const width = columns.reduce((sum, c) => sum + WIDTH[c.kind], 3);
  const hasSums = columns.some((c) => c.kind === "number");
  return (
    <>
      <p id={hint} className="sr-only">
        {t.rows.leave}
      </p>
      {/* A cell the keyboard goes to must not end up below the names or the soft edge. */}
      <Sideways className="scroll-pl-(--name) scroll-pr-8 border-t border-border [--name:15rem] phone:[--name:11rem]">
        <table
          ref={grid}
          role="grid"
          aria-label={table.title || t.untitled}
          aria-describedby={hint}
          aria-rowcount={total + 1}
          aria-readonly={readOnly || undefined}
          // Paper cannot be moved sideways, so there every column finds its place.
          className="table-fixed border-separate border-spacing-0 text-sm print:w-full! print:table-auto print:text-xs"
          style={{ width: `max(100%, calc(var(--name) + ${width}rem))` }}
          onClick={click}
          onKeyDown={keys}
          onCopy={copy}
          onPaste={paste}
          onFocus={(e) => {
            focused.current = true;
            const at = spotOf(e.target);
            if (at && (at.spot.row !== active?.row || at.spot.column !== active?.column)) setActive(at.spot);
          }}
          onBlur={(e) => {
            if (e.target.isConnected) focused.current = false;
          }}
        >
          <colgroup>
            <col className="print:w-auto!" style={{ width: "var(--name)" }} />
            {columns.map((c) => (
              <col key={c.id} className="print:w-auto!" style={{ width: `${WIDTH[c.kind]}rem` }} />
            ))}
            <col />
          </colgroup>
          <thead>
            <tr>
              {all.map((column) => {
                const sorted = sort?.column === column.id ? sort : null;
                return (
                  <th
                    key={column.id}
                    data-head={column.id}
                    scope="col"
                    role="columnheader"
                    aria-sort={sorted ? (sorted.down ? "descending" : "ascending") : undefined}
                    className={cn(
                      "border-b border-r border-border bg-surface p-0 text-left text-xs font-medium text-text-2",
                      column.id === NAME_COLUMN && "sticky left-0 z-2",
                    )}
                  >
                    {renaming === column.id ? (
                      <ColumnName
                        column={column}
                        onDone={(byKey) => {
                          setRenaming(null);
                          if (byKey) setHead(column.id);
                        }}
                      />
                    ) : (
                      <ColumnMenu
                        column={column}
                        sort={sort}
                        onRename={() => setRenaming(column.id)}
                        onFilter={() => onFilter(column)}
                        onTurned={setHead}
                      >
                        <span className="truncate">{column.name}</span>
                        {sorted ? (
                          sorted.down ? (
                            <ArrowDownIcon size={13} className="flex-none text-text" />
                          ) : (
                            <ArrowUpIcon size={13} className="flex-none text-text" />
                          )
                        ) : null}
                      </ColumnMenu>
                    )}
                  </th>
                );
              })}
              <td className="border-b border-border p-0">
                {readOnly ? null : (
                  <div data-print-hide="">
                    <AddColumn onMade={setRenaming} />
                  </div>
                )}
              </td>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, n) => (
              <GridRow
                key={row.id}
                row={row}
                index={n + 2}
                columns={columns}
                active={here?.row === row.id ? here.column : null}
                editing={editing?.row === row.id ? editing : null}
                apart={apart.has(row.id)}
                onLeave={leave}
              />
            ))}
            {adding === null || readOnly ? null : (
              <NewRow
                key={adding}
                columns={columns}
                index={rows.length + 2}
                onClose={(byKey) => {
                  setAdding((n) => (n === adding ? null : n));
                  if (byKey) newRow.current?.focus();
                }}
                onMade={(spot, byKey) => {
                  setAdding(null);
                  if (byKey) goTo(spot);
                  else write(spot);
                }}
                onUp={() => {
                  setAdding(null);
                  if (rowIds.length > 0) goTo({ row: rowIds.at(-1)!, column: NAME_COLUMN });
                  else newRow.current?.focus();
                }}
              />
            )}
          </tbody>
          {hasSums && rows.length > 0 ? (
            <tfoot>
              <tr className="text-text-2">
                <td className="sticky left-0 z-1 border-b border-r border-border bg-surface px-2.5 py-1.5 text-xs">
                  {t.rows.sum}
                </td>
                {columns.map((c) => (
                  <td
                    key={c.id}
                    className="border-b border-r border-border px-2.5 py-1.5 tabular-nums text-text"
                  >
                    {c.kind === "number" ? (
                      <span aria-label={`${t.rows.sum}, ${c.name}`}>{numberLabel(sums[c.id] ?? 0)}</span>
                    ) : null}
                  </td>
                ))}
                <td aria-hidden="true" className="border-b border-border" />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </Sideways>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-sm" data-print-hide="">
        {readOnly ? null : (
          <Button
            ref={newRow}
            data-new-row=""
            variant="plain"
            onClick={() => setAdding((n) => (n ?? 0) + 1)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" || rowIds.length === 0) return;
              e.preventDefault();
              goTo({ row: rowIds.at(-1)!, column: NAME_COLUMN });
            }}
          >
            <PlusIcon size={16} />
            {t.rows.new}
          </Button>
        )}
        {rows.length < total ? (
          <Button variant="plain" onClick={() => void store.more()}>
            {t.rows.more(Math.min(100, total - rows.length))}
          </Button>
        ) : null}
        <span className="ml-auto text-xs text-text-2">{t.rows.count(Math.max(total, rows.length))}</span>
      </div>
    </>
  );
}

const GridRow = memo(function GridRow({
  row,
  index,
  columns,
  active,
  editing,
  apart,
  onLeave,
}: {
  row: TableRow;
  index: number;
  columns: Column[];
  /** The column the keyboard is on, when it is in this row. */
  active: string | null;
  editing: Editing | null;
  apart: boolean;
  onLeave: (from: Spot, how: Leave) => void;
}) {
  const { readOnly } = useTable();
  const cell = (column: Column) => {
    const open = editing?.column === column.id;
    const shared = {
      "data-column": column.id,
      tabIndex: active === column.id && !open ? 0 : -1,
      "aria-readonly": readOnly || row.locked || undefined,
    };
    const inside = open ? (
      <CellEditor
        column={column}
        row={row}
        start={editing.start}
        onLeave={(how) => onLeave({ row: row.id, column: column.id }, how)}
      />
    ) : null;
    if (column.id === NAME_COLUMN)
      return (
        <th
          key={column.id}
          {...shared}
          scope="row"
          role="rowheader"
          className={cn(
            cellClass,
            "group/name sticky left-0 z-1 bg-surface pr-1 font-medium",
            !readOnly && "cursor-text",
            open && OPEN,
          )}
        >
          {inside ?? (
            <div className="flex items-start gap-1">
              <span
                className={cn(
                  "min-w-0 flex-1 [overflow-wrap:anywhere]",
                  !row.title && "font-normal text-text-2",
                )}
              >
                {row.title || t.rows.untitled}
                {row.hasText ? (
                  <span title={t.rows.hasText} className="ml-1 text-text-2">
                    <DocIcon size={14} className="inline align-[-0.125rem]" />
                    <span className="sr-only">{t.rows.hasText}</span>
                  </span>
                ) : null}
                {apart ? (
                  <span className="mt-0.5 block text-xs font-normal text-text-2">{t.rows.apart}</span>
                ) : null}
              </span>
              <RowTools row={row} reached={active !== null} />
            </div>
          )}
        </th>
      );
    return (
      <td
        key={column.id}
        {...shared}
        role="gridcell"
        className={cn(cellClass, !readOnly && "hover:bg-hover", open && `bg-surface ${OPEN}`)}
      >
        {inside ?? <CellShow column={column} row={row} />}
      </td>
    );
  };
  return (
    <tr data-row={row.id} aria-rowindex={index} className="group/row">
      {cell(NAME)}
      {columns.map(cell)}
      <td aria-hidden="true" className="border-b border-border" />
    </tr>
  );
});
