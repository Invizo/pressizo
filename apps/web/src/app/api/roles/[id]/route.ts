import { actorFrom, readJsonBody, roleResponse } from "@studio/core/rbac/roles-http";
import { deleteRole, updateRole } from "@studio/core/rbac/roles";
import { db } from "@studio/core/db/client";
import { clientIp } from "@studio/core/auth/http";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.roles");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const ip = clientIp(request.headers, authDeps().trustProxy);
  const { id } = await params;
  return roleResponse(await updateRole(db(), actorFrom(guard.session, ip), id, body));
}

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.roles");
  if (!guard.ok) return guard.response;
  const ip = clientIp(request.headers, authDeps().trustProxy);
  const { id } = await params;
  return roleResponse(await deleteRole(db(), actorFrom(guard.session, ip), id));
}
