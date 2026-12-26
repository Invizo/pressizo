import { jsonResponse } from "@studio/core/auth/http";
import { removeInstallation } from "@studio/github/installations";
import { guardRequest } from "../../../../../lib/guard";
import { githubActor, githubDeps, notConfiguredResponse } from "../../../../../lib/github";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Owner only: declines a waiting account or stops using an approved one. Refused while its repository is connected. */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const result = await removeInstallation(deps, githubActor(guard.session, request), (await params).id);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}
