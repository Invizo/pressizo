import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { tableStamp } from "@studio/core/docs/table/rows";
import { tableGone } from "@studio/core/docs/table/tables";
import { docAnswer, type DocContext } from "../../../../../../../lib/docs";
import { guardRequest } from "../../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** A word that changes with every change in the table. An open page asks for it often, and for the rows only then. */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const stamp = await tableStamp(db(), guard.session, (await context.params).id);
  return docAnswer(stamp === null ? tableGone() : { ok: true, stamp });
}
