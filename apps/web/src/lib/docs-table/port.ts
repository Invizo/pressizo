import type { TableLook } from "@studio/core/docs/table/look";
import type { CellNames, TableRow } from "@studio/core/docs/table/rows";
import type { TableInfo } from "@studio/core/docs/table/tables";
import { docCall } from "../docs-api";
import type { RowAnswer, RowChange, TablePort } from "./store";

/** Changes one row. Links between tables have a route of their own, because two rows change. */
const setRow =
  (csrfToken: string) =>
  (row: string, { links, ...rest }: RowChange) =>
    links
      ? docCall<RowAnswer>(`/${row}/links`, csrfToken, {
          method: "POST",
          body: { column: links.column, add: links.add.map((r) => r.id), remove: links.remove },
        })
      : docCall<RowAnswer>(`/${row}/values`, csrfToken, { method: "PATCH", body: rest, keepalive: true });

const changeTable =
  (id: string, csrfToken: string): TablePort["change"] =>
  (change, trial) =>
    docCall(`/${id}/table`, csrfToken, { method: "POST", body: trial ? { ...change, trial } : change });

/** A table at the server. */
export const tablePort = (id: string, csrfToken: string): TablePort => ({
  look: ({ view, search, month, offset, group }) => {
    const query = new URLSearchParams();
    if (view) query.set("view", view);
    if (search.trim()) query.set("q", search.trim());
    if (month) query.set("month", month);
    if (offset > 0) query.set("offset", String(offset));
    if (group !== undefined) query.set("group", group ?? "");
    return docCall(`/${id}/table/rows?${query}`, csrfToken);
  },
  stamp: () => docCall(`/${id}/table/stamp`, csrfToken),
  change: changeTable(id, csrfToken),
  add: (row, view) => docCall(`/${id}/table/rows`, csrfToken, { method: "POST", body: { ...row, view } }),
  set: setRow(csrfToken),
});

type OneRow = { table: TableInfo; row: TableRow; names: CellNames };

/** One row as if it were a whole table, so its page works like a table with one line. */
export const rowLook = ({ table, row, names }: OneRow): TableLook => ({
  kind: "rows",
  table,
  view: table.views[0]!.id,
  stamp: `${table.revision}|${table.locked}|${row.updatedAt}`,
  rows: [row],
  names,
  total: 1,
  sums: {},
});

export function rowPort(id: string, table: string, csrfToken: string): TablePort {
  const look = async () => {
    const answer = await docCall<OneRow>(`/${id}/values`, csrfToken);
    return answer.ok ? { ok: true as const, data: rowLook(answer.data) } : answer;
  };
  return {
    look,
    stamp: look,
    change: changeTable(table, csrfToken),
    // A row has no other rows to add.
    add: () => Promise.reject(new Error("not a table")),
    set: setRow(csrfToken),
  };
}
