import { jsonResponse } from "@studio/core/auth/http";
import { cleanExecutions } from "@studio/core/backup/executions";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupDeps } from "../../../../../lib/backup";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Takes entries off the list. Body: { what: "failed" } or { what: "deleted" }, the ones that are nowhere any more. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { what } = await readJsonBody(request);
  if (what !== "failed" && what !== "deleted")
    return jsonResponse(400, { error: "bad_request", message: "Send what: failed or deleted." });
  return jsonResponse(200, { removed: await cleanExecutions((await backupDeps()).db, what) });
}
