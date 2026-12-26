import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { connectRepository } from "@studio/github/connection";
import { syncRepository } from "@studio/github/import";
import { guardRequest } from "../../../../lib/guard";
import { githubActor, githubDeps, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/** Body: { installationId, repository: "owner/name", branch }. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const body = await readJsonBody(request);
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const result = await connectRepository(deps, githubActor(guard.session, request), {
    installationId: text(body.installationId),
    repository: text(body.repository),
    branch: text(body.branch),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  // Read the site's apps and posts right away so the page has something to show. A failure is shown on the Integrations page.
  const synced = await syncRepository(deps, githubActor(guard.session, request));
  return jsonResponse(200, {
    status: result.connection.status,
    apps: synced.ok ? (synced.apps?.count ?? null) : null,
    posts: synced.ok ? synced.imported + synced.updated : null,
    appsError: synced.ok ? synced.appsError : synced.message,
  });
}
