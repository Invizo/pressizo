import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { asPlanKind, PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { createSkill } from "@studio/core/plan/skills";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authDeps } from "../../../lib/auth";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { name, instructions, kind?, appSlug? }. Saves a writing skill. Needs the same as saving an idea of that kind. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, PLAN_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const result = await createSkill(
    db(),
    guard.session,
    {
      name: typeof body.name === "string" ? body.name : "",
      instructions: typeof body.instructions === "string" ? body.instructions : "",
      kind: asPlanKind(body.kind) ?? "both",
      appSlug: typeof body.appSlug === "string" ? body.appSlug : null,
    },
    { ip: clientIp(request.headers, authDeps().trustProxy) },
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, { id: result.id });
}
