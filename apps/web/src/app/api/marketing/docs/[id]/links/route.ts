import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { DOC_MESSAGES, docNotFound, fail } from "@studio/core/docs/messages";
import { linkRows } from "@studio/core/docs/table/links";
import { rowById, rowIds } from "@studio/core/docs/table/rows";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { column, add?, remove? }: numbers of rows of the other table of that column. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const [add, remove] = [rowIds(body.add ?? []), rowIds(body.remove ?? [])];
  if (!add || !remove) return docAnswer(fail(400, "unknown", DOC_MESSAGES.unknown));
  const change = { column: textOf(body.column) ?? "", add, remove };
  const done = await linkRows(db(), guard.session, id, change, docOptions(request));
  if (!done.ok) return docAnswer(done);
  const found = await rowById(db(), guard.session, id);
  return docAnswer(found ? { ok: true, row: found.row, names: found.names } : docNotFound());
}
