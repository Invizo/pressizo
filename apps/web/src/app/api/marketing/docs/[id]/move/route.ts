import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { moveDoc } from "@studio/core/docs/docs";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { parentId (null: the top), before?, share? }. 409 `will_be_shared` until `share` says that it is meant. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const to = {
    parentId: textOf(body.parentId) ?? null,
    before: textOf(body.before),
    share: body.share === true,
  };
  return docAnswer(await moveDoc(db(), guard.session, (await context.params).id, to, docOptions(request)));
}
