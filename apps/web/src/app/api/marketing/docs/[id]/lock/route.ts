import { db } from "@studio/core/db/client";
import { DOC_LOCK_PERMISSION, mayWriteDocs } from "@studio/core/docs/access";
import { lockDoc } from "@studio/core/docs/docs";
import { docNotFound } from "@studio/core/docs/messages";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { on }. Needs the permission to lock, and like every doc the one to open it. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_LOCK_PERMISSION);
  if (!guard.ok) return guard.response;
  if (!mayWriteDocs(guard.session)) return docAnswer(docNotFound());
  const body = await readJsonBody(request);
  return docAnswer(
    await lockDoc(db(), guard.session, (await context.params).id, body.on === true, docOptions(request)),
  );
}
