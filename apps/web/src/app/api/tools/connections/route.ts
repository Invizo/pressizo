import { readJsonBody } from "@studio/core/rbac/roles-http";
import { createConnections } from "@studio/core/tools/connections";
import { readToolSettings } from "@studio/core/tools/access";
import { db } from "@studio/core/db/client";
import { connectionAnswer, refuseConnecting, toolMember } from "../../../../lib/tool-member";
import { tokenDeps } from "../../../../lib/tools";

export const dynamic = "force-dynamic";

/**
 * Body: { name, scopes, days: number | null, apps: string[] | null }. Makes a connection for the caller, while the
 * workspace lets them create their own. For other members there is /members, which needs "workspace.tools".
 */
export async function POST(request: Request): Promise<Response> {
  const member = await toolMember(request);
  if (!member.ok) return member.response;
  const refused = await refuseConnecting(member.session);
  if (refused) return refused;
  const { name, scopes, days, apps } = await readJsonBody(request);
  const result = await createConnections(
    tokenDeps(),
    member.acting,
    await readToolSettings(db()),
    [member.session.member.id],
    { name, scopes, days, apps },
  );
  return connectionAnswer(request, member.acting, result, 201);
}
