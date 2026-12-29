import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { myTasks } from "@studio/core/work/list";
import { createTask } from "@studio/core/work/tasks";
import { textOf } from "../../../../lib/docs";
import { guardRequest } from "../../../../lib/guard";
import { today } from "../../../../lib/time-zone";
import { fieldsIn, taskOptions, textsOf, workAnswer, workBody } from "../../../../lib/work";

export const dynamic = "force-dynamic";

/** The open tasks of the member who asks. `?waiting=1`: also those that wait for another one. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const waiting = new URL(request.url).searchParams.get("waiting") === "1";
  return jsonResponse(200, await myTasks(db(), guard.session, await today(), { waiting }));
}

/** Body: { projectId, name } and any other field of a task, with the names of its parts. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const read = await workBody(request);
  if (!read.ok) return read.response;
  const { body } = read;
  const input = {
    ...fieldsIn(body),
    projectId: textOf(body.projectId) ?? "",
    name: textOf(body.name) ?? "",
    parts: textsOf(body.parts),
  };
  return workAnswer(await createTask(db(), guard.session, input, await taskOptions(request)));
}
