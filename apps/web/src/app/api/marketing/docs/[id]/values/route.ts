import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { docNotFound } from "@studio/core/docs/messages";
import { changeRow, rowById } from "@studio/core/docs/table/rows";
import { tableInfo } from "@studio/core/docs/table/tables";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** A row of a table with its values, and the columns they stand in. */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const found = await rowById(db(), guard.session, (await context.params).id);
  return docAnswer(
    found ? { ok: true, table: tableInfo(found.table), row: found.row, names: found.names } : docNotFound(),
  );
}

/** Body: { title?, values? }, by the number of the column; null empties a cell. What is not sent stays as it is. */
export async function PATCH(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request, 60_000);
  const values =
    body.values && typeof body.values === "object" ? (body.values as Record<string, unknown>) : {};
  const change = { title: textOf(body.title), values };
  const done = await changeRow(db(), guard.session, id, change, docOptions(request));
  if (!done.ok) return docAnswer(done);
  const found = await rowById(db(), guard.session, id);
  return docAnswer(found ? { ok: true, row: found.row, names: found.names } : docNotFound());
}
