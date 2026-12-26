import { jsonResponse } from "@studio/core/auth/http";
import { deleteExecution } from "@studio/core/backup/executions";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupActor, backupDeps, isId, notFound } from "../../../../../lib/backup";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Deletes a backup from this server with its entry. Body: { storages: true } also deletes the copies in S3. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isId(id)) return notFound();
  const { storages } = await readJsonBody(request);
  const actor = backupActor(guard.session, request);
  const result = await deleteExecution(await backupDeps(), actor, id, storages === true);
  if (!result.ok) return jsonResponse(result.status, { error: "refused", message: result.message });
  return jsonResponse(200, { ok: true });
}
