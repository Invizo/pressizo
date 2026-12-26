import { clientIp } from "@studio/core/auth/http";
import { inviteResponse, teamActorFrom } from "@studio/core/team/http";
import { resendInvite } from "@studio/core/team/invites";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.members");
  if (!guard.ok) return guard.response;
  const deps = authDeps();
  const ip = clientIp(request.headers, deps.trustProxy);
  const { id } = await params;
  return inviteResponse(await resendInvite(deps, teamActorFrom(guard.session, ip), id));
}
