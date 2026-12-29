import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { restoreDoc } from "@studio/core/docs/docs";
import { docAnswer, docOptions, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Brings a deleted doc back. `atTop` says that the doc it was in is gone. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  return docAnswer(await restoreDoc(db(), guard.session, (await context.params).id, docOptions(request)));
}
