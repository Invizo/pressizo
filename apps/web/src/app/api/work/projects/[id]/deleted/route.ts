import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { deletedTasks } from "@studio/core/work/list";
import { guardRequest } from "../../../../../../lib/guard";
import type { WorkContext } from "../../../../../../lib/work";

export const dynamic = "force-dynamic";

/** Tasks of the project that were deleted in the last 30 days. */
export async function GET(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const tasks = await deletedTasks(db(), guard.session, (await context.params).id);
  return jsonResponse(200, { tasks });
}
