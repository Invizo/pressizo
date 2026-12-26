import { completeAppCreation } from "@studio/github/app-setup";
import { installPageUrl } from "@studio/github/user-check";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";
import { githubActor, githubDeps, githubSetupDeps, integrationsRedirect } from "../../../../../lib/github";

export const dynamic = "force-dynamic";

const OUTCOME = {
  state: "create_state",
  expired: "create_expired",
  busy: "create_busy",
  unavailable: "create_failed",
  exists: "create_exists",
} as const;

/**
 * The manifest's redirect_url. GitHub sends `code` and the `state` we gave it; the code is swapped for the App's
 * values on the server and never reaches the page. Owner only, so a link opened by anyone else stores nothing.
 * The Owner then goes straight on to GitHub's page for choosing the account and the repositories.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const url = new URL(request.url);
  const { appUrl, secret } = authDeps();
  const memberId = guard.session.member.id;
  const result = await completeAppCreation(githubSetupDeps(), githubActor(guard.session, request), memberId, {
    code: url.searchParams.get("code"),
    state: url.searchParams.get("state"),
  });
  if (!result.ok) {
    const target = new URL("/integrations", appUrl);
    target.searchParams.set("github", OUTCOME[result.code]);
    return Response.redirect(target.toString(), 303);
  }
  const deps = await githubDeps();
  return deps ? Response.redirect(installPageUrl(deps, secret, memberId), 303) : integrationsRedirect(null);
}
