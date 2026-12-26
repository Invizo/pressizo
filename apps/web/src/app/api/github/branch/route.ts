import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { changeBranch } from "@studio/github/connection";
import { guardRequest } from "../../../../lib/guard";
import { githubActor, githubDeps, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/** Body: { branch }. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const body = await readJsonBody(request);
  const branch = typeof body.branch === "string" ? body.branch.trim() : "";
  const result = await changeBranch(deps, githubActor(guard.session, request), branch);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { branch: result.connection.branch });
}
