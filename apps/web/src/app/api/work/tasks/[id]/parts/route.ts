import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { addParts } from "@studio/core/work/parts";
import { guardRequest } from "../../../../../../lib/guard";
import { textsOf, workAnswer, workBody, workOptions, type WorkContext } from "../../../../../../lib/work";

export const dynamic = "force-dynamic";

/** Body: { names }. Adds parts at the end. */
export async function POST(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const read = await workBody(request);
  if (!read.ok) return read.response;
  const names = textsOf(read.body.names) ?? [];
  const { id } = await context.params;
  return workAnswer(await addParts(db(), guard.session, id, names, workOptions(request)));
}
