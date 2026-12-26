import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { failureResponse, teamActorFrom } from "@studio/core/team/http";
import { revokeInvite } from "@studio/core/team/invites";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.members");
  if (!guard.ok) return guard.response;
  const deps = authDeps();
  const ip = clientIp(request.headers, deps.trustProxy);
  const { id } = await params;
  const result = await revokeInvite(deps, teamActorFrom(guard.session, ip), id);
  return result.ok ? jsonResponse(200, { invite: result.invite }) : failureResponse(result);
}
