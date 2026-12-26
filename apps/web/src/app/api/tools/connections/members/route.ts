import { clientIp } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { readToolSettings } from "@studio/core/tools/access";
import { createConnections } from "@studio/core/tools/connections";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";
import { connectionAnswer } from "../../../../../lib/tool-member";
import { tokenDeps } from "../../../../../lib/tools";

export const dynamic = "force-dynamic";

/**
 * Body: { members: string[], name, scopes, days: number | null, apps: string[] | null }. Makes one connection for each
 * of these members, every one with its own code. Needs "workspace.tools"; for an Owner's connection, an Owner.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.tools");
  if (!guard.ok) return guard.response;
  const { members, name, scopes, days, apps } = await readJsonBody(request);
  const acting = { session: guard.session, ip: clientIp(request.headers, authDeps().trustProxy) };
  const result = await createConnections(tokenDeps(), acting, await readToolSettings(db()), members, {
    name,
    scopes,
    days,
    apps,
  });
  return connectionAnswer(request, acting, result, 201);
}
