"use client";

import { Button, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "@studio/ui";
import { useId, useState, type ReactNode } from "react";
import { homeText as t } from "../../lib/home-text";
import { Card } from "./card";

export type ChartTable = { caption: string; head: string[]; rows: (string | number)[][] };

/**
 * One chart with the same numbers as a table. The toggle is a real button: the table is the text equivalent for
 * screen readers and keyboard users, and its scroll region is focusable. `updated` is always shown.
 */
export function ChartCard({
  title,
  question,
  updated,
  chart,
  table,
}: {
  title: string;
  question: string;
  updated: string;
  chart: ReactNode;
  table: ChartTable;
}) {
  const [asTable, setAsTable] = useState(false);
  const id = useId();
  return (
    <Card
      title={title}
      question={question}
      updated={updated}
      action={
        <Button aria-pressed={asTable} aria-controls={id} onClick={() => setAsTable((v) => !v)}>
          {asTable ? t.showChart : t.showTable}
        </Button>
      }
    >
      <div id={id} className={asTable ? "max-h-96 overflow-y-auto" : undefined}>
        {asTable ? (
          <Table label={table.caption}>
            <caption className="sr-only">{table.caption}</caption>
            <TableHead>
              <TableRow>
                {table.head.map((h, i) => (
                  <TableHeaderCell key={h + i}>{h}</TableHeaderCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {table.rows.map((row, r) => (
                <TableRow key={r}>
                  {row.map((cell, c) => (
                    <TableCell
                      key={c}
                      className={c > 0 && typeof cell === "number" ? "tabular-nums" : undefined}
                    >
                      {cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          chart
        )}
      </div>
    </Card>
  );
}
