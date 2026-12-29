"use client";

import type { Column } from "@studio/core/docs/table/columns";
import { DropdownMenuItem, useToast } from "@studio/ui";
import { tablesText } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";
import { useTable } from "./table-use";

const t = tablesText.inCalendar;

/** Puts the rows of a table on their days in the Calendar of the Studio, or takes them out of it. */
export function InCalendarItem({ column }: { column: Column }) {
  const { table, change, go } = useTable();
  const { canPosts } = useDocs();
  const { show } = useToast();
  const there = table.calendarColumn === column.id;
  return (
    <DropdownMenuItem
      onSelect={async () => {
        if (!(await change({ do: "show_in_calendar", column: there ? null : column.id }))) return;
        show({
          title: there ? t.out : t.in,
          description: there ? undefined : t.about(column.name),
          tone: "success",
          group: "table",
          // Whoever sees posts may open the Calendar.
          ...(!there && canPosts
            ? { action: { label: t.open, altText: t.open, onSelect: () => go("/calendar") } }
            : {}),
        });
      }}
    >
      {there ? t.hide : t.show}
    </DropdownMenuItem>
  );
}
