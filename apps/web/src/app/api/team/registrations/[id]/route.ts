import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { failureResponse, teamActorFrom } from "@studio/core/team/http";
import { approveRegistration, declineRegistration } from "@studio/core/team/registrations";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Body: { "action": "approve", "roleId", "appScope"? } or { "action": "decline" }, for someone who registered. */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.members");
  if (!guard.ok) return guard.response;
  const { action, ...body } = await readJsonBody(request);
  if (action !== "approve" && action !== "decline") {
    return jsonResponse(400, { error: "bad_action", message: "Choose approve or decline." });
  }
  const deps = authDeps();
  const actor = teamActorFrom(guard.session, clientIp(request.headers, deps.trustProxy));
  const { id } = await params;
  const result =
    action === "approve"
      ? await approveRegistration(deps, actor, id, body)
      : await declineRegistration(deps, actor, id);
  if (!result.ok) return failureResponse(result);
  void result.settled;
  return jsonResponse(200, { ok: true });
}
