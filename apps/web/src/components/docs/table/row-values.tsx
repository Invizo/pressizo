"use client";

import type { Column } from "@studio/core/docs/table/columns";
import type { CellNames, TableRow } from "@studio/core/docs/table/rows";
import type { TableInfo } from "@studio/core/docs/table/tables";
import { Button, cn, PlusIcon } from "@studio/ui";
import { useEffect, useRef, useState } from "react";
import { cellWords } from "../../../lib/docs-table/look";
import { rowLook, rowPort } from "../../../lib/docs-table/port";
import { TableStore } from "../../../lib/docs-table/store";
import { tablesText as t } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";
import { CellEditor, CellShow, TickBox } from "./cells";
import { AddColumn, ColumnName } from "./column-menu";
import { TableProvider, useTable, useTableStore, type TableUse } from "./table-use";

export type OpenRow = { table: TableInfo; row: TableRow; names: CellNames };

/** What a row has in its table, on its own page above its text. */
export function RowValues({ given, go }: { given: OpenRow; go: TableUse["go"] }) {
  const { csrfToken } = useDocs();
  const frame = useRef<HTMLElement>(null);
  const { store, state } = useTableStore(
    () => new TableStore(rowPort(given.row.id, given.table.id, csrfToken), { first: rowLook(given) }),
    frame,
  );
  const row = state.rows[0];
  return (
    <section ref={frame} aria-label={t.values.label} className="px-4 pb-5 desktop:pl-17 desktop:pr-8">
      {state.table && row && state.trouble !== "gone" ? (
        <TableProvider store={store} state={state} table={state.table} go={go}>
          <Values row={row} />
        </TableProvider>
      ) : null}
    </section>
  );
}

function Values({ row }: { row: TableRow }) {
  const { table, readOnly, state, store } = useTable();
  const [editing, setEditing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => store.hold(editing !== null), [store, editing]);
  const fixed = readOnly || row.locked;
  return (
    <div className="grid max-w-[74ch] gap-1 border-y border-border py-2 text-sm">
      {state.waiting ? (
        <p role="alert" className="rounded-md bg-warn-bg px-3 py-1.5 text-warn">
          {t.noConnection}
        </p>
      ) : null}
      {table.columns.length > 0 ? (
        <dl className="m-0 grid gap-0.5">
          {table.columns.map((column) => (
            <div
              key={column.id}
              className="grid grid-cols-[minmax(6rem,11rem)_minmax(0,1fr)] items-start gap-x-3 phone:grid-cols-[minmax(5rem,8rem)_minmax(0,1fr)]"
            >
              <dt className="min-h-8 content-center py-1 text-text-2 [overflow-wrap:anywhere] touch:min-h-tap">
                {renaming === column.id ? (
                  <ColumnName column={column} onDone={() => setRenaming(null)} />
                ) : (
                  column.name
                )}
              </dt>
              <dd className="m-0 min-w-0">
                <Value
                  column={column}
                  row={row}
                  fixed={fixed}
                  open={editing === column.id}
                  onOpen={(on) => setEditing(on ? column.id : null)}
                />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {readOnly ? null : (
        <AddColumn onMade={setRenaming}>
          <Button variant="plain" className="justify-self-start text-text-2" data-print-hide="">
            <PlusIcon size={16} />
            {t.values.addColumn}
          </Button>
        </AddColumn>
      )}
    </div>
  );
}

const box = "min-h-8 content-center rounded-md px-2 py-1 touch:min-h-tap";

/** One value. The whole field can be pressed, and links in it still open what they name. */
function Value({
  column,
  row,
  fixed,
  open,
  onOpen,
}: {
  column: Column;
  row: TableRow;
  fixed: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const { state, today } = useTable();
  const button = useRef<HTMLButtonElement>(null);
  const words = cellWords(column, row, state.names, today);
  if (column.kind === "tick")
    return (
      <label className={cn(box, "grid w-fit cursor-pointer touch:min-w-tap touch:justify-items-center")}>
        <TickBox column={column} row={row} reached />
      </label>
    );
  if (open)
    return (
      <div className={cn(box, "bg-surface outline-2 -outline-offset-2 outline-focus")}>
        <CellEditor
          column={column}
          row={row}
          start={null}
          onLeave={(how) => {
            onOpen(false);
            // Somewhere else was pressed: the focus is there already.
            if (how !== null) requestAnimationFrame(() => button.current?.focus());
          }}
        />
      </div>
    );
  return (
    <div className={cn(box, "relative", !fixed && "hover:bg-hover")}>
      {fixed ? null : (
        <button
          ref={button}
          type="button"
          data-column={column.id}
          aria-label={t.cell.label(column.name, words)}
          className="absolute inset-0 rounded-md"
          onClick={() => onOpen(true)}
        />
      )}
      <div className="pointer-events-none relative [&_a]:pointer-events-auto">
        {words ? <CellShow column={column} row={row} /> : <span className="text-text-2">{t.cell.empty}</span>}
      </div>
    </div>
  );
}
