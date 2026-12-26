import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { failureResponse, teamActorFrom } from "@studio/core/team/http";
import { changeAccess, removeMember, restoreMember, suspendMember } from "@studio/core/team/members";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const ACTIONS = {
  suspend: suspendMember,
  restore: restoreMember,
  remove: removeMember,
  access: changeAccess,
} as const;

/**
 * Body: { "action": "suspend" | "restore" | "remove" } or { "action": "access", "roleId", "appScope"? }.
 * The membership rules decide who may do what to whom.
 */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.members");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const action = typeof body.action === "string" ? body.action : "";
  if (!Object.hasOwn(ACTIONS, action)) {
    return jsonResponse(400, { error: "bad_action", message: "Choose suspend, restore, remove or access." });
  }
  const deps = authDeps();
  const ip = clientIp(request.headers, deps.trustProxy);
  const { id } = await params;
  const run = ACTIONS[action as keyof typeof ACTIONS];
  const result = await run(deps, teamActorFrom(guard.session, ip), id, body);
  return result.ok ? jsonResponse(200, { member: result.member }) : failureResponse(result);
}
