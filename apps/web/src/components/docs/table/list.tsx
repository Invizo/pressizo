"use client";

import type { Column } from "@studio/core/docs/table/columns";
import { Button, cn } from "@studio/ui";
import { cellWords } from "../../../lib/docs-table/look";
import { tablesText as t } from "../../../lib/tables-text";
import { AddRow } from "./add-row";
import { CellShow, TickBox } from "./cells";
import { RowTools } from "./row-tools";
import { useTable } from "./table-use";

/** Rows as lines, for a table that is mostly read. The first tick box stands in front, so it works as a to-do list. */
export function RowList({ columns, total }: { columns: Column[]; total: number }) {
  const { state, store, go, today } = useTable();
  const { rows } = state;
  const tick = columns.find((c) => c.kind === "tick");
  const others = columns.filter((c) => c !== tick);
  return (
    <div className="grid gap-1">
      {rows.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-border border-y border-border p-0">
          {rows.map((row) => {
            const done = tick && row.values[tick.id] === true;
            return (
              <li
                key={row.id}
                data-row={row.id}
                className="group/row flex items-start gap-2 px-1 py-1.5 text-sm hover:bg-hover"
              >
                {tick ? (
                  <label className="grid h-6 flex-none cursor-pointer place-items-center touch:size-tap">
                    <TickBox column={tick} row={row} reached />
                  </label>
                ) : null}
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
                  <a
                    href={`/docs/${row.id}`}
                    draggable={false}
                    className={cn(
                      "min-w-[min(100%,12rem)] flex-1 font-medium no-underline [overflow-wrap:anywhere] hover:underline touch:flex touch:min-h-tap touch:items-center",
                      done ? "text-text-2" : "text-text",
                    )}
                    onClick={(e) => {
                      e.preventDefault();
                      go(`/docs/${row.id}`, e.metaKey || e.ctrlKey);
                    }}
                  >
                    {row.title || t.rows.untitled}
                  </a>
                  {others.map((c) =>
                    cellWords(c, row, state.names, today) === "" ? null : (
                      <span key={c.id} className="flex min-w-0 max-w-full items-center gap-1.5">
                        <span
                          className={c.kind === "tick" || c.kind === "number" ? "text-text-2" : "sr-only"}
                        >
                          {c.name}
                        </span>
                        <CellShow column={c} row={row} short />
                      </span>
                    ),
                  )}
                  {state.apart.has(row.id) ? (
                    <span className="w-full text-xs text-text-2">{t.rows.apart}</span>
                  ) : null}
                </div>
                <RowTools row={row} reached beside="link" />
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-print-hide="">
        <AddRow label={t.rows.new} />
        {rows.length < total ? (
          <Button variant="plain" onClick={() => void store.more()}>
            {t.rows.more(Math.min(100, total - rows.length))}
          </Button>
        ) : null}
        <span className="ml-auto text-xs text-text-2">
          {total === 0 && rows.length === 0 ? t.rows.empty : t.rows.count(Math.max(total, rows.length))}
        </span>
      </div>
    </div>
  );
}
