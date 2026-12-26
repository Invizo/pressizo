import { jsonResponse } from "@studio/core/auth/http";
import { removeStoredApp } from "@studio/github/app-setup";
import { guardRequest } from "../../../../lib/guard";
import { githubActor, githubSetupDeps } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/** Owner only: removes the stored App setup (never the App on GitHub). Refused while a repository is connected. */
export async function DELETE(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const result = await removeStoredApp(githubSetupDeps(), githubActor(guard.session, request));
  if (!result.ok) return jsonResponse(409, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}
