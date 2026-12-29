import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { readableDoc } from "@studio/core/docs/docs";
import { docNotFound } from "@studio/core/docs/messages";
import { docNames } from "@studio/core/docs/names";
import { refsIn, type DocJson } from "@studio/core/docs/schema";
import { docAnswer, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Titles and states of what the doc names, as they are now and as far as the member may see them. */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const doc = await readableDoc(db(), guard.session, (await context.params).id);
  if (!doc) return docAnswer(docNotFound());
  return jsonResponse(200, { names: await docNames(db(), guard.session, refsIn(doc.body as DocJson)) });
}
