import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { createAccessToken } from "@studio/core/tools/tokens";
import { refuseConnecting, toolMember } from "../../../../lib/tool-member";
import { tokenDeps } from "../../../../lib/tools";

export const dynamic = "force-dynamic";

/**
 * Body: { name, scopes, days, apps: string[] | null }. Makes an access token for the caller and answers with it once.
 * Any member may, while the workspace lets them connect tools; the token can never do more than the member.
 */
export async function POST(request: Request): Promise<Response> {
  const member = await toolMember(request);
  if (!member.ok) return member.response;
  const refused = await refuseConnecting(member.session);
  if (refused) return refused;
  const body = await readJsonBody(request);
  const result = await createAccessToken(
    tokenDeps(),
    { ...member.actor, appScope: member.session.member.appScope },
    { name: body.name, scopes: body.scopes, days: body.days, apps: body.apps },
  );
  if (!result.ok)
    return jsonResponse(result.status, { error: result.code, message: result.message, field: result.field });
  return jsonResponse(201, { id: result.view.id, name: result.view.name, token: result.token });
}
