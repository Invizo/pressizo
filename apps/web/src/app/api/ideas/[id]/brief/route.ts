import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { writeBrief } from "@studio/core/plan/brief-doc";
import { docAnswer, docOptions, type DocContext } from "../../../../../lib/docs";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The brief of an idea as a doc, made when it has none yet: { id }. An idea the member does not plan with answers 404. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  return docAnswer(await writeBrief(db(), guard.session, (await context.params).id, docOptions(request)));
}
