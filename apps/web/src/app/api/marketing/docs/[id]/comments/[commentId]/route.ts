import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { deleteComment, settleComment } from "@studio/core/docs/comments";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions } from "../../../../../../../lib/docs";
import { guardRequest } from "../../../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; commentId: string }> };

/** Body: { settled }. */
export async function PATCH(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id, commentId } = await context.params;
  const settled = (await readJsonBody(request)).settled === true;
  return docAnswer(await settleComment(db(), guard.session, id, commentId, settled, docOptions(request)));
}

/** Only one's own, and only without answers. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id, commentId } = await context.params;
  return docAnswer(await deleteComment(db(), guard.session, id, commentId));
}
