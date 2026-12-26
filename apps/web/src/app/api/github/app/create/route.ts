import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { startAppCreation } from "@studio/github/app-setup";
import { guardRequest } from "../../../../../lib/guard";
import { githubSetupDeps } from "../../../../../lib/github";

export const dynamic = "force-dynamic";

/**
 * Owner only. Returns the address and the manifest the browser posts to GitHub as a form (GitHub wants a browser
 * POST, not a server call). The state in the address binds the return trip to this member.
 *
 * Body: { organization }, the organization that will own the App, or null for the Owner's own GitHub account. A
 * missing or wrong name is refused with 422 and never falls back to the own account.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const started = await startAppCreation(githubSetupDeps(), guard.session.member.id, body.organization);
  if (!started.ok) {
    const status = started.code === "organization" ? 422 : 409;
    return jsonResponse(status, { error: started.code, message: started.message });
  }
  return jsonResponse(200, {
    url: started.url,
    manifest: started.manifest,
    webhookActive: started.webhookActive,
  });
}
