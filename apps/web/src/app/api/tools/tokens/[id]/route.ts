import { jsonResponse } from "@studio/core/auth/http";
import { revokeAccessToken } from "@studio/core/tools/tokens";
import { toolMember } from "../../../../../lib/tool-member";
import { tokenDeps } from "../../../../../lib/tools";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Ends an access token at once. A member ends their own, someone with "workspace.tools" everyone's; else 404. */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const member = await toolMember(request);
  if (!member.ok) return member.response;
  const { id } = await params;
  const result = await revokeAccessToken(tokenDeps(), member.actor, id, member.reach);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ended: true });
}
