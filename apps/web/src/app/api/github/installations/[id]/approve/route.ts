import { jsonResponse } from "@studio/core/auth/http";
import { approveInstallation } from "@studio/github/installations";
import { guardRequest } from "../../../../../../lib/guard";
import { githubActor, githubDeps, notConfiguredResponse } from "../../../../../../lib/github";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Owner only: lets the Studio use the repositories this GitHub account gave the App. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const result = await approveInstallation(deps, githubActor(guard.session, request), (await params).id);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { account: result.installation.accountLogin });
}
