import { isCheckState, verifyInstallState } from "@studio/github/install-state";
import { isInstallationId } from "@studio/github/installations";
import { completeUserCheck, startUserCheck } from "@studio/github/user-check";
import { authorize } from "@studio/core/rbac/authorize";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";
import { githubActor, githubDeps, integrationsRedirect, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/**
 * The App's Setup URL and its Callback URL. GitHub calls it twice for one install:
 *
 * 1. After the install, with `installation_id`. Anyone can type that number, so nothing is stored: the member who
 *    started the install is sent on to GitHub's sign-in, with the number inside a signed state.
 * 2. After the sign-in, with `code`. GitHub is asked whether this person can access that installation. Only then is it
 *    stored. An Owner who chose the account has approved it with that; anyone else's choice waits for an Owner.
 *
 * "Find accounts that already have the App" (/api/github/find) starts with step 2 and no number. What it finds waits
 * for an Owner, who did not choose each account.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const { secret } = authDeps();
  const memberId = guard.session.member.id;
  const query = new URL(request.url).searchParams;
  const state = query.get("state");

  if (isCheckState(state)) {
    const answer = { code: query.get("code"), state, error: query.get("error") };
    // As a change, so that an Owner who previews another role approves nothing.
    const mayApprove = authorize(guard.session, "workspace.setup", { mutation: true }).ok;
    const actor = githubActor(guard.session, request);
    const result = await completeUserCheck(deps, secret, actor, memberId, answer, { mayApprove });
    if (!result.ok) return integrationsRedirect(result.problem);
    if (result.approved.length > 0) return integrationsRedirect("approved");
    return integrationsRedirect(result.added.length > 0 ? "added" : "known");
  }

  // "Redirect on update": someone changed the App's repositories on GitHub. Nothing is added, the page lists them anew.
  if (!state && query.get("setup_action") === "update") return integrationsRedirect(null);
  if (!verifyInstallState(secret, memberId, state)) return integrationsRedirect("state");
  // An organization member without the right to install Apps only sends a request to the organization's owners.
  if (query.get("setup_action") === "request") return integrationsRedirect("requested");
  const installationId = query.get("installation_id") ?? "";
  if (!isInstallationId(installationId)) return integrationsRedirect("state");
  const next = startUserCheck(deps, secret, memberId, installationId);
  return next ? Response.redirect(next, 303) : integrationsRedirect("client");
}
