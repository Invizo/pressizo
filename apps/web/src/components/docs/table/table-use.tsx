"use client";

import { toLocalInput } from "@studio/core/blog/time";
import type { TableChange, TableChanged } from "@studio/core/docs/table/change";
import type { CellValue, Column } from "@studio/core/docs/table/columns";
import type { TableRow } from "@studio/core/docs/table/rows";
import type { TableInfo } from "@studio/core/docs/table/tables";
import { useToast } from "@studio/ui";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { docCall } from "../../../lib/docs-api";
import { TableStore, type RowChange, type TableState } from "../../../lib/docs-table/store";
import { tablesText as t } from "../../../lib/tables-text";
import { useDocActions } from "../doc-actions";
import { useDocs } from "../docs-context";

/** What every part of one open table shares. */
export type TableUse = {
  store: TableStore;
  state: TableState;
  table: TableInfo;
  readOnly: boolean;
  /** The day it is for the team. */
  today: string;
  go: (href: string, newTab?: boolean) => void;
  /** Changes a row. What the server says no to is shown as a message. */
  set: (row: TableRow, change: RowChange) => Promise<boolean>;
  add: (row: { title?: string; values?: Record<string, CellValue> }) => Promise<TableRow | null>;
  /** Changes the table. Null when the server said no, and then the message is there already. */
  change: (change: TableChange) => Promise<TableChanged | null>;
  copyRow: (row: TableRow) => Promise<void>;
  removeRow: (row: TableRow) => Promise<void>;
  /** Deletes a column at once, because it can be brought back. */
  removeColumn: (column: Column) => Promise<void>;
  undoColumn: (column: Column, id: string) => Promise<void>;
};

const TableContext = createContext<TableUse | null>(null);

export function useTable(): TableUse {
  const value = useContext(TableContext);
  if (!value) throw new Error("useTable must be used inside a table");
  return value;
}

/** Starts and stops the store with the page, and lets it rest while the table is out of sight. */
export function useTableStore(
  make: () => TableStore,
  frame: RefObject<HTMLElement | null>,
): { store: TableStore; state: TableState } {
  const [store] = useState(make);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  useEffect(() => {
    let near = true;
    const settle = () => store.setHidden(!near || document.visibilityState === "hidden");
    const watch = new IntersectionObserver(([entry]) => {
      near = entry!.isIntersecting;
      settle();
    });
    if (frame.current) watch.observe(frame.current);
    const closing = (event: BeforeUnloadEvent) => {
      if (store.unsent) event.preventDefault();
    };
    store.start();
    document.addEventListener("visibilitychange", settle);
    window.addEventListener("beforeunload", closing);
    return () => {
      watch.disconnect();
      document.removeEventListener("visibilitychange", settle);
      window.removeEventListener("beforeunload", closing);
      store.stop();
    };
  }, [store, frame]);
  return { store, state };
}

export function TableProvider({
  store,
  state,
  table,
  go,
  children,
}: {
  store: TableStore;
  state: TableState;
  table: TableInfo;
  go: TableUse["go"];
  children: ReactNode;
}) {
  const { csrfToken, timeZone, reload } = useDocs();
  const { show } = useToast();
  const act = useDocActions();
  const today = toLocalInput(new Date(), timeZone).slice(0, 10);

  const value = useMemo<TableUse>(() => {
    const no = (message: string) => show({ title: message, tone: "error", group: "table" });
    const change = async (one: TableChange) => {
      const answer = await store.change(one);
      if (!answer.ok) no(answer.message);
      return answer.ok ? answer.data : null;
    };
    const undoColumn = async (column: Column, id: string) => {
      if (await change({ do: "undo_column", column: id }))
        show({ title: t.columns.isBack(column.name), tone: "success", group: "table" });
    };
    return {
      store,
      state,
      table,
      readOnly: table.locked,
      today,
      go,
      set: async (row, one) => {
        const problem = await store.set(row.id, one);
        if (problem) no(problem);
        return problem === null;
      },
      add: async (row) => {
        const made = await store.add(row);
        if (made.ok) return made.row;
        no(made.message);
        return null;
      },
      change,
      copyRow: async (row) => {
        const made = await docCall("", csrfToken, { method: "POST", body: { copyOf: row.id } });
        if (made.ok) await store.refresh();
        else no(made.message);
      },
      removeRow: async (row) => {
        const done = await docCall(`/${row.id}`, csrfToken, { method: "DELETE" });
        if (!done.ok) return no(done.message);
        store.forget(row.id);
        show({
          title: t.rows.deleted(row.title || t.rows.untitled),
          tone: "success",
          action: {
            label: t.rows.undo,
            altText: t.rows.undoAlt,
            onSelect: () =>
              void act
                .back({ id: row.id, title: row.title || t.rows.untitled, parentId: null })
                .then(() => store.refresh()),
          },
        });
        await reload();
      },
      removeColumn: async (column) => {
        const done = await change({ do: "delete_column", column: column.id });
        if (!done) return;
        show({
          title: t.columns.deleted(column.name),
          description: t.columns.deletedViews(done.views ?? []),
          tone: "success",
          group: "table",
          action: {
            label: t.columns.undo,
            altText: t.columns.undoAlt,
            onSelect: () => void undoColumn(column, done.undo!),
          },
        });
      },
      undoColumn,
    };
  }, [store, state, table, today, go, csrfToken, show, act, reload]);

  return <TableContext.Provider value={value}>{children}</TableContext.Provider>;
}
