import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { setToolSettings } from "@studio/core/tools/access";
import { guardRequest } from "../../../../lib/guard";
import { toolActor } from "../../../../lib/tools";

export const dynamic = "force-dynamic";

/**
 * Body: { access: "off" | "owners" | "chosen" | "everyone", readOnly, publishing }, and with "chosen" the IDs in
 * `roles` and `members`. Owner only: needs "workspace.setup".
 */
export async function PUT(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const result = await setToolSettings(db(), toolActor(guard.session, request), body);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, result.settings);
}
