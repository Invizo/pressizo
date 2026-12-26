import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { endPreview } from "@studio/core/rbac/preview";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Leaves the preview. Checked against the member's own role, since a preview is read-only. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.roles", { realRole: true });
  if (!guard.ok) return guard.response;
  const deps = authDeps();
  await endPreview(deps, guard.session, clientIp(request.headers, deps.trustProxy));
  return jsonResponse(200, { ok: true });
}
