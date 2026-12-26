import { jsonResponse } from "@studio/core/auth/http";
import { storageById, validateStorage } from "@studio/core/backup/storages";
import { backupDeps, isId, notFound } from "../../../../../../lib/backup";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Asks a storage whether it answers, now instead of at the next hourly check. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const deps = await backupDeps();
  const storage = isId(id) ? await storageById(deps.db, id) : null;
  if (!storage) return notFound();
  return jsonResponse(200, { storage: await validateStorage(deps, storage) });
}
