import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { setWorkspaceName } from "@studio/core/workspace/name";
import { guardRequest } from "../../../../lib/guard";
import { toolActor } from "../../../../lib/tools";

export const dynamic = "force-dynamic";

/** Body: { name }, empty to take it away. Owner only: needs "workspace.setup". */
export async function PUT(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { name } = await readJsonBody(request);
  const result = await setWorkspaceName(db(), toolActor(guard.session, request), name);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { name: result.name });
}
