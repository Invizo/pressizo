import { clientIp } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { inviteResponse, teamActorFrom } from "@studio/core/team/http";
import { createInvite } from "@studio/core/team/invites";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.members");
  if (!guard.ok) return guard.response;
  const deps = authDeps();
  const ip = clientIp(request.headers, deps.trustProxy);
  const body = await readJsonBody(request);
  return inviteResponse(await createInvite(deps, teamActorFrom(guard.session, ip), body), 201);
}
