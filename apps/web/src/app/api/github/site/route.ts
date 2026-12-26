import { jsonResponse } from "@studio/core/auth/http";
import { inAppScope } from "@studio/core/rbac/authorize";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { saveSiteSetup } from "@studio/github/site-setup";
import { guardRequest } from "../../../../lib/guard";
import { githubActor, githubDeps, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/** Body: the setup of the site (SiteProfile). Stores it and reads the posts it describes. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const result = await saveSiteSetup(deps, githubActor(guard.session, request), await readJsonBody(request));
  if (!result.ok) {
    // A member who reaches only some apps learns that posts of others are in work, not which ones.
    const named = result.posts?.filter((p) => inAppScope(guard.session, p.app));
    return jsonResponse(result.status, {
      error: result.code,
      message: result.message,
      ...(result.problems ? { problems: result.problems } : {}),
      ...(named
        ? {
            posts: named.map(({ id, title }) => ({ id, title })),
            otherPosts: result.posts!.length - named.length,
          }
        : {}),
    });
  }
  const { synced } = result;
  return jsonResponse(200, {
    posts: synced.ok ? synced.imported + synced.updated : null,
    removed: synced.ok ? synced.removed : null,
    skipped: synced.ok ? synced.skipped.length : null,
    readError: synced.ok ? synced.appsError : synced.message,
  });
}
