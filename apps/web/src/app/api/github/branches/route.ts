import { jsonResponse } from "@studio/core/auth/http";
import { listBranchNames } from "@studio/github/connection";
import { guardRequest } from "../../../../lib/guard";
import { githubDeps, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/** ?installation=<id>&repository=owner/name: the branches of one repository of an approved installation. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const query = new URL(request.url).searchParams;
  const result = await listBranchNames(deps, query.get("installation") ?? "", query.get("repository") ?? "");
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { branches: result.branches });
}
