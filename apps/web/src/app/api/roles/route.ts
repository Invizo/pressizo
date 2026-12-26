import { actorFrom, readJsonBody, roleResponse } from "@studio/core/rbac/roles-http";
import { createRole } from "@studio/core/rbac/roles";
import { db } from "@studio/core/db/client";
import { clientIp } from "@studio/core/auth/http";
import { authDeps } from "../../../lib/auth";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.roles");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const ip = clientIp(request.headers, authDeps().trustProxy);
  return roleResponse(await createRole(db(), actorFrom(guard.session, ip), body), 201);
}
