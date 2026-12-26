import { jsonResponse } from "@studio/core/auth/http";
import { disconnectRepository } from "@studio/github/connection";
import { guardRequest } from "../../../../lib/guard";
import { githubActor, githubDeps, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const result = await disconnectRepository(deps, githubActor(guard.session, request));
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}
