import { jsonResponse } from "@studio/core/auth/http";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { setTimeZone } from "@studio/core/workspace/time-zone";
import { guardRequest } from "../../../../lib/guard";
import { toolActor } from "../../../../lib/tools";

export const dynamic = "force-dynamic";

/** Body: { timeZone }, an IANA name. Owner only: needs "workspace.setup". */
export async function PUT(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { timeZone } = await readJsonBody(request);
  const actor = toolActor(guard.session, request);
  const result = await setTimeZone(db(), actor, timeZone, config().WORKSPACE_TIME_ZONE);
  if (!result.ok) return jsonResponse(result.status, { error: "invalid", message: result.message });
  return jsonResponse(200, { timeZone: result.zone });
}
