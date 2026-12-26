import { jsonResponse } from "@studio/core/auth/http";
import { importStatus, requestImport } from "@studio/core/backup/import";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupActor, backupDeps, refusedUnlessOwner } from "../../../../lib/backup";
import { importSource } from "../../../../lib/import-source";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** How the last import went. While one runs, the proxy answers instead, with the step. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const last = await importStatus((await backupDeps()).db);
  return jsonResponse(200, { import: last && { id: last.id, state: last.state, message: last.message } });
}

/** Replaces the state of the Studio with a backup. Body: the source and { word: "RESTORE" }. The worker does it. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const refused = refusedUnlessOwner(guard.session);
  if (refused) return refused;
  const body = await readJsonBody(request);
  const actor = backupActor(guard.session, request);
  const result = await requestImport(await backupDeps(), actor, importSource(body), body.word);
  if (!result.ok) return jsonResponse(result.status, { error: "refused", message: result.message });
  return jsonResponse(202, { id: result.id });
}
