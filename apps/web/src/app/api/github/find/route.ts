import { startUserCheck } from "@studio/github/user-check";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";
import { githubDeps, integrationsRedirect, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/**
 * "Find accounts that already have the App": the member signs in on GitHub, and /api/github/callback lists the accounts
 * they can access that the Studio does not know. They all wait for an Owner's approval.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const next = startUserCheck(deps, authDeps().secret, guard.session.member.id, null);
  return next ? Response.redirect(next, 303) : integrationsRedirect("client");
}
