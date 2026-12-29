"use client";

import { DOC_LIMITS } from "@studio/core/docs/schema";
import { NAME_COLUMN, type Column } from "@studio/core/docs/table/columns";
import { cn } from "@studio/ui";
import { useEffect, useRef, useState } from "react";
import type { Spot } from "../../../lib/docs-table/look";
import { tablesText as t } from "../../../lib/tables-text";
import { useNames } from "./add-row";
import { cellClass, OPEN } from "./cells";

/**
 * The line a new row is written in. It is there with the press, before the server knows anything: a phone opens its
 * keyboard only then, and the first letters would be lost on a slow connection.
 */
export function NewRow({
  columns,
  index,
  onClose,
  onMade,
  onUp,
}: {
  columns: Column[];
  index: number;
  onClose: (byKey: boolean) => void;
  /** The row is there, and its next value is asked for. By key only the cell is reached, by a press it opens. */
  onMade: (spot: Spot, byKey: boolean) => void;
  onUp: () => void;
}) {
  const { words, setWords, name, send } = useNames();
  const [going, setGoing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [index]);

  async function goOn(column: string, byKey: boolean) {
    if (going) return;
    setGoing(true);
    const made = await send();
    setGoing(false);
    if (made) onMade({ row: made.id, column }, byKey);
  }
  return (
    <tr aria-rowindex={index}>
      <th scope="row" role="rowheader" className={cn(cellClass, "sticky left-0 z-1 bg-surface", OPEN)}>
        <input
          ref={field}
          autoFocus
          value={words}
          readOnly={going}
          maxLength={DOC_LIMITS.title}
          aria-label={t.rows.nameField}
          placeholder={t.columns.name}
          className="w-full bg-transparent p-0 font-medium text-inherit outline-none placeholder:font-normal placeholder:text-text-2 focus-visible:outline-none touch:text-base"
          onChange={(e) => setWords(e.target.value)}
          onBlur={() => {
            if (going) return;
            if (!name) return onClose(false);
            void send().then((made) => made && onClose(false));
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (name) void send();
              else onClose(true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.nativeEvent.stopImmediatePropagation();
              onClose(true);
            } else if (e.key === "Tab" && !e.shiftKey && (name || columns.length > 0)) {
              e.preventDefault();
              void goOn(columns[0]?.id ?? NAME_COLUMN, true);
            } else if (e.key === "ArrowUp" && !words) {
              e.preventDefault();
              onUp();
            }
          }}
        />
      </th>
      {columns.map((column) => (
        <td
          key={column.id}
          role="gridcell"
          className={cn(cellClass, "hover:bg-hover")}
          // Before the field is left, so the press is not lost with it.
          onPointerDown={(e) => {
            e.preventDefault();
            void goOn(column.id, false);
          }}
        />
      ))}
      <td aria-hidden="true" className="border-b border-border" />
    </tr>
  );
}
