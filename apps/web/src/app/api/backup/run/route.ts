import { jsonResponse } from "@studio/core/auth/http";
import { startExecution } from "@studio/core/backup/executions";
import { BUSY } from "@studio/core/backup/storages";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupActor, backupDeps } from "../../../../lib/backup";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Asks the worker for a backup now. Body: { confirm: true }, so an empty call starts nothing. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  if ((await readJsonBody(request)).confirm !== true)
    return jsonResponse(400, { error: "bad_request", message: "Send confirm: true to start a backup." });
  const by = backupActor(guard.session, request);
  const started = await startExecution((await backupDeps()).db, { trigger: "manual", by });
  if (!started.ok) return jsonResponse(409, { error: "running", message: BUSY.message, id: started.running });
  return jsonResponse(202, { id: started.id });
}
