import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { addComment } from "@studio/core/work/parts";
import { textOf } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";
import { workAnswer, workBody, workOptions, type WorkContext } from "../../../../../../lib/work";

export const dynamic = "force-dynamic";

/** Body: { text }. Whoever is named in it with "@" gets a notice. */
export async function POST(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const read = await workBody(request);
  if (!read.ok) return read.response;
  const text = textOf(read.body.text) ?? "";
  const { id } = await context.params;
  return workAnswer(await addComment(db(), guard.session, id, text, workOptions(request)));
}
