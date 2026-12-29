import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { deleteComment } from "@studio/core/work/parts";
import { guardRequest } from "../../../../../../../lib/guard";
import { workAnswer } from "../../../../../../../lib/work";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; commentId: string }> };

/** Deletes a comment of the member's own. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id, commentId } = await context.params;
  return workAnswer(await deleteComment(db(), guard.session, id, commentId));
}
