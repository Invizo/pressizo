"use client";

import type { TableRow } from "@studio/core/docs/table/rows";
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MoreIcon,
} from "@studio/ui";
import type { ReactNode } from "react";
import { tablesText as t } from "../../../lib/tables-text";
import { useTable } from "./table-use";

const onUse =
  "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 " +
  "data-[state=open]:opacity-100 touch:opacity-100";

/** What can be done with a row, at the end of its name. */
export function RowTools({
  row,
  reached,
  moves,
  beside = "words",
}: {
  row: TableRow;
  /** Tab reaches them only in the row the keyboard is in, or a long table would be a long way. */
  reached: boolean;
  /** More that can be done with it where it stands now. */
  moves?: ReactNode;
  /** A name that is a link is as high as a finger needs it. The words in a cell are not, so there they reach over them. */
  beside?: "words" | "link";
}) {
  const { go, copyRow, removeRow, readOnly } = useTable();
  const title = row.title || t.rows.untitled;
  const tab = reached ? 0 : -1;
  return (
    <span
      className={cn("-my-0.5 flex flex-none", beside === "link" ? "touch:my-0" : "touch:-my-2.5")}
      data-print-hide=""
    >
      <a
        href={`/docs/${row.id}`}
        tabIndex={tab}
        aria-label={t.rows.openLabel(title)}
        draggable={false}
        className={cn(
          "inline-flex min-h-6 items-center rounded-sm px-1.5 text-xs font-medium text-link hover:bg-hover touch:hidden",
          onUse,
        )}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          go(`/docs/${row.id}`, e.metaKey || e.ctrlKey);
        }}
      >
        {t.rows.open}
      </a>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            tabIndex={tab}
            data-row-menu=""
            aria-label={t.rows.menu(title)}
            className={cn(
              "grid size-6 place-items-center rounded-sm text-text-2 hover:bg-hover hover:text-text touch:size-tap",
              onUse,
            )}
          >
            <MoreIcon size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => go(`/docs/${row.id}`)}>{t.rows.open}</DropdownMenuItem>
          {readOnly ? null : (
            <>
              {moves}
              <DropdownMenuItem onSelect={() => void copyRow(row)}>{t.rows.copy}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={row.locked}
                className="text-crit data-[disabled]:text-text-2"
                onSelect={() => void removeRow(row)}
              >
                {t.rows.delete}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
