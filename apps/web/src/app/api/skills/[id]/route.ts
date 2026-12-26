import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { asPlanKind, PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { deleteSkill, updateSkill } from "@studio/core/plan/skills";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Body: any of { name, instructions, kind, appSlug }. A skill the member may not use answers 404. */
export async function PATCH(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, PLAN_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const result = await updateSkill(
    db(),
    guard.session,
    id,
    {
      ...(text(body.name) === undefined ? {} : { name: text(body.name)! }),
      ...(text(body.instructions) === undefined ? {} : { instructions: text(body.instructions)! }),
      ...(asPlanKind(body.kind) ? { kind: asPlanKind(body.kind)! } : {}),
      ...(body.appSlug === null || typeof body.appSlug === "string" ? { appSlug: body.appSlug } : {}),
    },
    { ip: clientIp(request.headers, authDeps().trustProxy) },
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}

/** Deletes the skill. Ideas that used it stay, without a skill. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, PLAN_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const result = await deleteSkill(db(), guard.session, id, {
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}
