import { canCheckUsers, installPageUrl } from "@studio/github/user-check";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";
import { githubDeps, integrationsRedirect, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/**
 * Connect with GitHub, once the App exists: straight on to GitHub's page for choosing the account and its repositories.
 * GitHub returns to /api/github/callback.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  // The return from an install could not be checked, so do not start one.
  if (!canCheckUsers(deps)) return integrationsRedirect("client");
  return Response.redirect(installPageUrl(deps, authDeps().secret, guard.session.member.id), 303);
}
