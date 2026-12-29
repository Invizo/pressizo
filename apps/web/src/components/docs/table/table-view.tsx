"use client";

import type { Column } from "@studio/core/docs/table/columns";
import type { TableInfo } from "@studio/core/docs/table/tables";
import type { View } from "@studio/core/docs/table/views";
import { Button, cn, ErrorState, LoadingState } from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { seenColumns } from "../../../lib/docs-table/look";
import type { TableState, TableStore } from "../../../lib/docs-table/store";
import { tablesText as t } from "../../../lib/tables-text";
import { Board } from "./board";
import { TableCalendar } from "./calendar";
import { Grid } from "./grid";
import { RowList } from "./list";
import { TableProvider, useTable, useTableStore, type TableUse } from "./table-use";
import { ColumnNeeded, ViewTabs } from "./view-tabs";
import { ViewTools } from "./view-tools";

/** A table with its views, on its own page and inside a text. */
export function TableView({
  make,
  go,
  first,
  onFirst,
  onView,
  onLeave,
  head,
  gone,
  whenBack,
  className,
}: {
  /** Called once, for the table this stands for. */
  make: () => TableStore;
  go: TableUse["go"];
  /** The view a text shows first, and how to change that. */
  first?: string | null;
  onFirst?: (view: string) => void;
  /** Told whenever another view is opened. */
  onView?: (view: string) => void;
  onLeave?: () => void;
  /** Stands above the views, once the table is there. */
  head?: (table: TableInfo, state: TableState) => ReactNode;
  /** Instead of a table that is not there any more. */
  gone: ReactNode;
  /** Calls when a table that is not there may be there again. */
  whenBack?: (ask: () => void) => () => void;
  className?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const { store, state } = useTableStore(make, frame);
  const { table, trouble } = state;
  const wait = useRef(whenBack);
  useEffect(
    () => (trouble === "gone" ? wait.current?.(() => void store.refresh()) : undefined),
    [trouble, store],
  );
  return (
    <div ref={frame} className={cn("grid min-w-0 gap-2", className)}>
      {trouble === "gone" ? (
        gone
      ) : table ? (
        <TableProvider store={store} state={state} table={table} go={go}>
          {head?.(table, state)}
          <Open first={first} onFirst={onFirst} onView={onView} onLeave={onLeave} />
        </TableProvider>
      ) : trouble ? (
        <ErrorState what={t.loading} reason={trouble} onRetry={() => void store.refresh()} />
      ) : (
        <LoadingState what={t.loading} rows={3} />
      )}
    </div>
  );
}

function Open({
  first,
  onFirst,
  onView,
  onLeave,
}: {
  first?: string | null;
  onFirst?: (view: string) => void;
  onView?: (view: string) => void;
  onLeave?: () => void;
}) {
  const { state, table, store } = useTable();
  const [filterBy, setFilterBy] = useState<string | null>(null);
  const chosen = table.views.find((v) => v.id === state.view) ?? table.views[0]!;
  // Until the rows of another view are here, the one before stays, a little quieter.
  const view = table.views.find((v) => v.id === state.shownView) ?? chosen;
  const told = useRef(chosen.id);
  const tell = useRef(onView);
  tell.current = onView;
  useEffect(() => {
    if (told.current === chosen.id) return;
    told.current = chosen.id;
    tell.current?.(chosen.id);
  }, [chosen.id]);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <ViewTabs first={first} onFirst={onFirst} />
        <ViewTools key={chosen.id} view={chosen} filterBy={filterBy} onFilterBy={setFilterBy} />
      </div>
      {state.waiting ? (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-x-3 rounded-md bg-warn-bg px-3 py-1.5 text-sm text-warn"
        >
          {t.noConnection}
          <button
            type="button"
            className="min-h-7 font-medium underline underline-offset-3 hover:no-underline touch:min-h-tap"
            onClick={() => store.again()}
          >
            {t.again}
          </button>
        </p>
      ) : null}
      {state.trouble ? (
        <ErrorState what={t.loading} reason={state.trouble} onRetry={() => void store.refresh()} />
      ) : (
        <div
          aria-busy={state.loading || undefined}
          className={cn("grid min-w-0 gap-2", state.loading && "opacity-60")}
        >
          <Rows view={view} onFilter={(column) => setFilterBy(column.id)} onLeave={onLeave} />
        </div>
      )}
    </>
  );
}

function Rows({
  view,
  onFilter,
  onLeave,
}: {
  view: View;
  onFilter: (column: Column) => void;
  onLeave?: () => void;
}) {
  const { state, table, readOnly, change } = useTable();
  const { shown, rows, search } = state;
  if (!shown) return <LoadingState what={t.loading} rows={3} />;
  if (shown.kind === "column_needed") return <ColumnNeeded view={view} />;
  const columns = seenColumns(table.columns, view.hidden);
  const none = rows.length === 0 && (search !== "" || view.filters.length > 0);
  const said = none ? (
    <p className="flex flex-wrap items-center gap-x-3 text-sm text-text-2">
      {search ? t.rows.nothingFound(search) : t.rows.nothingFits}
      {search || readOnly ? null : (
        <Button
          variant="plain"
          onClick={() => void change({ do: "change_view", view: view.id, filters: [] })}
        >
          {t.rows.clear}
        </Button>
      )}
    </p>
  ) : null;
  const body = () => {
    if (shown.kind === "board") {
      const column = table.columns.find((c) => c.id === view.group);
      return column ? <Board column={column} columns={columns} /> : <ColumnNeeded view={view} />;
    }
    if (shown.kind === "calendar") {
      const column = table.columns.find((c) => c.id === view.date);
      return column ? <TableCalendar column={column} columns={columns} /> : <ColumnNeeded view={view} />;
    }
    if (view.kind === "list") return <RowList columns={columns} total={shown.total} />;
    return (
      <Grid
        columns={columns}
        sort={view.sort}
        total={shown.total}
        sums={shown.sums}
        onFilter={onFilter}
        onLeave={onLeave}
      />
    );
  };
  return (
    <>
      {said}
      {body()}
    </>
  );
}

/** Said in the place of a table that was deleted or that this member may not open. */
export const TableGone = () => (
  <p className="rounded-lg bg-surface-2 px-3.5 py-2.5 text-sm text-text-2">{t.gone}</p>
);
