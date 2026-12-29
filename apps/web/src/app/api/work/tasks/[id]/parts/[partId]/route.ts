import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { changePart, deletePart } from "@studio/core/work/parts";
import { textOf } from "../../../../../../../lib/docs";
import { guardRequest } from "../../../../../../../lib/guard";
import { workAnswer, workOptions } from "../../../../../../../lib/work";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; partId: string }> };

/** Body: any of { name } and { done }. */
export async function PATCH(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id, partId } = await context.params;
  const body = await readJsonBody(request);
  const change = { name: textOf(body.name), done: typeof body.done === "boolean" ? body.done : undefined };
  return workAnswer(await changePart(db(), guard.session, id, partId, change, workOptions(request)));
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id, partId } = await context.params;
  return workAnswer(await deletePart(db(), guard.session, id, partId, workOptions(request)));
}
