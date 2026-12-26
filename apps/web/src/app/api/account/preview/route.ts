import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { startPreview } from "@studio/core/rbac/preview";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Starts a read-only preview of the Studio as another role. Needs "manage roles" held by the member's own role. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.roles", { realRole: true });
  if (!guard.ok) return guard.response;
  const deps = authDeps();
  const body = await readJsonBody(request);
  const result = await startPreview(
    deps,
    guard.session,
    body.roleId,
    clientIp(request.headers, deps.trustProxy),
  );
  if (!result.ok) return jsonResponse(result.status, { error: "not_found", message: result.message });
  return jsonResponse(200, { ok: true, roleName: result.roleName });
}
