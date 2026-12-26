import { removeStorage, saveStorage } from "@studio/core/backup/storages";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupActor, backupDeps, isId, notFound, storageResponse } from "../../../../../lib/backup";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/** Changes a storage after it answered with the new values. Empty keys keep the present ones. */
export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isId(id)) return notFound();
  const actor = backupActor(guard.session, request);
  return storageResponse(await saveStorage(await backupDeps(), actor, id, await readJsonBody(request)));
}

/** Forgets a storage and its keys. What is in the bucket stays. */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isId(id)) return notFound();
  return storageResponse(await removeStorage(await backupDeps(), backupActor(guard.session, request), id));
}
