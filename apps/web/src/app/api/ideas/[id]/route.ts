import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { asPlanKind, PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { deleteIdea, updateIdea } from "@studio/core/plan/ideas";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";
import { timeZone } from "../../../../lib/time-zone";

export const dynamic = "force-dynamic";

/** Body: any of { text, kind, appSlug, topics, plannedFor, skillId, autopilot }. Needs the same as saving an idea; other ideas answer 404. */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, PLAN_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const result = await updateIdea(
    db(),
    guard.session,
    id,
    {
      text: typeof body.text === "string" ? body.text : undefined,
      kind: asPlanKind(body.kind),
      appSlug: body.appSlug === null ? null : typeof body.appSlug === "string" ? body.appSlug : undefined,
      topics: Array.isArray(body.topics)
        ? body.topics.filter((x): x is string => typeof x === "string")
        : undefined,
      plannedFor:
        body.plannedFor === null ? null : typeof body.plannedFor === "string" ? body.plannedFor : undefined,
      skillId: body.skillId === null ? null : typeof body.skillId === "string" ? body.skillId : undefined,
      autopilot: body.autopilot === null || typeof body.autopilot === "boolean" ? body.autopilot : undefined,
    },
    { ip: clientIp(request.headers, authDeps().trustProxy), timeZone: await timeZone() },
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, PLAN_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const result = await deleteIdea(db(), guard.session, id, {
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}
