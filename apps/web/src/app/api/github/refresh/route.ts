import { jsonResponse } from "@studio/core/auth/http";
import { checkConnection } from "@studio/github/connection";
import { syncRepository } from "@studio/github/import";
import { guardRequest } from "../../../../lib/guard";
import { githubActor, githubDeps, notConfiguredResponse } from "../../../../lib/github";

export const dynamic = "force-dynamic";

/** "Refresh apps": checks the connection, then reads the site's app list again. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.github");
  if (!guard.ok) return guard.response;
  const deps = await githubDeps();
  if (!deps) return notConfiguredResponse();
  const connection = await checkConnection(deps);
  if (!connection)
    return jsonResponse(404, { error: "not_connected", message: "No repository is connected." });
  if (connection.status === "disconnected")
    return jsonResponse(409, {
      error: "disconnected",
      message: connection.lastError ?? "GitHub is disconnected.",
    });
  const result = await syncRepository(deps, githubActor(guard.session, request));
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, {
    added: result.apps?.added ?? [],
    removed: result.apps?.removed ?? [],
    apps: result.apps?.count ?? null,
    appsError: result.appsError,
    posts: {
      imported: result.imported,
      updated: result.updated,
      removed: result.removed,
      skipped: result.skipped.length,
    },
  });
}
