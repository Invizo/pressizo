import { jsonResponse } from "@studio/core/auth/http";
import { listAccountRepositories } from "@studio/github/installations";
import { guardRequest } from "../../../../lib/guard";
import { githubDeps, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/** ?installation=<id>: every repository of one approved account, the last changed first. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const installation = new URL(request.url).searchParams.get("installation") ?? "";
  const result = await listAccountRepositories(deps, installation);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, {
    account: result.account,
    repositories: result.repositories.map((r) => ({
      fullName: r.fullName,
      name: r.name,
      defaultBranch: r.defaultBranch,
      private: r.private,
      pushedAt: r.pushedAt?.toISOString() ?? null,
    })),
  });
}
