import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { fail } from "@studio/core/docs/messages";
import { CHANGE_MESSAGES, changeTable, TableChange } from "@studio/core/docs/table/change";
import { getTable, tableGone } from "@studio/core/docs/table/tables";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The columns and views of a table. */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const table = await getTable(db(), guard.session, (await context.params).id);
  return docAnswer(table ? { ok: true, table } : tableGone());
}

/**
 * Body: one change (docs/table/change.ts), for example { do: "add_column", kind: "date" }. With `trial: true` nothing
 * is changed, and the answer says how many values would be lost.
 */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request, 60_000);
  const change = TableChange.safeParse(body);
  if (!change.success) return docAnswer(fail(400, "unknown", CHANGE_MESSAGES.notKnown));
  return docAnswer(
    await changeTable(db(), guard.session, (await context.params).id, change.data, {
      ...docOptions(request),
      trial: body.trial === true,
    }),
  );
}
