import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { getTask } from "@studio/core/work/list";
import { taskNotFound } from "@studio/core/work/messages";
import { deleteTask, updateTask } from "@studio/core/work/tasks";
import { guardRequest } from "../../../../../lib/guard";
import {
  fieldsIn,
  taskOptions,
  workAnswer,
  workBody,
  workOptions,
  type WorkContext,
} from "../../../../../lib/work";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const task = await getTask(db(), guard.session, (await context.params).id);
  return task ? jsonResponse(200, { task }) : workAnswer(taskNotFound());
}

/** Body: { fields, was? }. `was` is what the member saw in these fields; one that differs by now stops the change. */
export async function PATCH(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const read = await workBody(request);
  if (!read.ok) return read.response;
  const { body } = read;
  const { done: _, ...was } = fieldsIn(body.was);
  return workAnswer(
    await updateTask(
      db(),
      guard.session,
      (await context.params).id,
      { fields: fieldsIn(body.fields), was },
      await taskOptions(request),
    ),
  );
}

/** It can be brought back for 30 days. */
export async function DELETE(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  return workAnswer(await deleteTask(db(), guard.session, (await context.params).id, workOptions(request)));
}
