import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { restoreTask } from "@studio/core/work/tasks";
import { guardRequest } from "../../../../../../lib/guard";
import { workAnswer, workOptions, type WorkContext } from "../../../../../../lib/work";

export const dynamic = "force-dynamic";

/** Brings back a deleted task. */
export async function POST(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  return workAnswer(await restoreTask(db(), guard.session, (await context.params).id, workOptions(request)));
}
