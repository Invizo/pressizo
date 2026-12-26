import { saveStorage } from "@studio/core/backup/storages";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupActor, backupDeps, storageResponse } from "../../../../lib/backup";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Adds an S3 storage after it answered. The keys are sealed and are in no answer. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const actor = backupActor(guard.session, request);
  return storageResponse(
    await saveStorage(await backupDeps(), actor, null, await readJsonBody(request)),
    201,
  );
}
